import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixtureCnpj } from './fixture-cnpj.mjs';
import { BASE, request, login } from '../scripts/b6-e2e-lib.mjs';
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

const url=BASE+'/control-plane/fmcc';
const tiers={
  IRON_START: { students:100,workout:50,advisory:100 },
  IRON_GROWTH: { students:300,workout:200,advisory:400 },
  IRON_SCALE: { students:700,workout:500,advisory:1000 },
  IRON_ENTERPRISE: { students:1500,workout:750,advisory:2500 },
};
async function call(path,{method='GET',body,key,secret=process.env.FMCC_IRON_CONTROL_PLANE_TOKEN}={}) {
  const response=await fetch(url+path,{method,headers:{
    'authorization':'Bearer '+(secret??''),
    'x-correlation-id':randomUUID(),
    ...(key?{'idempotency-key':key}:{}),
    ...(body?{'content-type':'application/json'}:{}),
  },...(body?{body:JSON.stringify(body)}:{})});
  const raw=await response.text();
  return {status:response.status,body:raw?JSON.parse(raw):null};
}

test('actual NestJS+PostgreSQL IRON exposes four immutable canonical tiers without a Cakto purchase',async()=>{
  const health=await call('/health');
  assert.equal(health.status,200);
  assert.equal(health.body.billing_authority,'FM_COMMAND');
  assert.equal((await call('/plan-versions',{secret:'wrong'})).status,401);
  const catalog=await call('/plan-versions');
  assert.equal(catalog.status,200);
  assert.equal(catalog.body.source_authority,'IRON_PRODUCT_PLAN_VERSION');
  const versions={};
  for(const code of Object.keys(tiers)){
    const rows=catalog.body.plans.filter(x=>x.plan_code===code);
    assert.equal(rows.length,1,'exactly one published version: '+code);
    assert.ok(rows[0].version>=1);
    versions[code]=rows[0].version;
  }
  const original=catalog.body.plans.filter(x=>x.plan_code==='IRON_V1');
  assert.ok(original.some(x=>x.version===1),'legacy published V1 remains immutable');
  const suffix=randomUUID().slice(0,8);
  const owner=(await request('/commercial/trial/start',{method:'POST',expected:201,body:{
    requestId:randomUUID(),email:'quota-'+suffix+'@example.com',
    password:process.env.B6_OWNER_PASSWORD,name:'QA Plan OWNER',
    gymName:'QA Plan Gym '+suffix,cnpj:fixtureCnpj(),timezone:'America/Sao_Paulo',
  }})).payload;
  assert.ok(owner.gymId&&owner.subscriptionId);
  const ownerSession=await login('quota-'+suffix+'@example.com',process.env.B6_OWNER_PASSWORD);
  const enroll=(label,expected)=>request('/students',{method:'POST',token:ownerSession.access_token,expected,body:{name:'QA '+label,email:label+'-'+suffix+'@example.com'}});
  const originalTrial=await prisma.tenantProductSubscription.findUniqueOrThrow({where:{id:owner.subscriptionId}});
  const expiredAt=new Date(Date.now()-60_000);
  const expiredFrom=new Date(expiredAt.getTime()-86_400_000);
  // Isolated DB only: verify expiry before any status materializer runs.
  await prisma.tenantProductSubscription.update({where:{id:owner.subscriptionId},data:{effectiveFrom:expiredFrom,effectiveUntil:expiredAt}});
  try {
    const count=await prisma.student.count({where:{gymId:owner.gymId}});
    await enroll('expired-trial',403);
    assert.equal(await prisma.student.count({where:{gymId:owner.gymId}}),count);
    assert.equal(await prisma.user.count({where:{email:'expired-trial-'+suffix+'@example.com'}}),0);
  } finally {
    await prisma.tenantProductSubscription.update({where:{id:owner.subscriptionId},data:{effectiveFrom:originalTrial.effectiveFrom,effectiveUntil:originalTrial.effectiveUntil}});
  }
  // Provenance remains authoritative even if the stored grant window is inconsistent.
  const provision=await prisma.commercialTrialProvisioning.findFirstOrThrow({where:{gymId:owner.gymId}});
  await prisma.commercialTrialProvisioning.update({where:{requestId:provision.requestId},data:{trialStartedAt:expiredFrom,trialEndsAt:expiredAt}});
  try { await enroll('expired-provenance',403); }
  finally { await prisma.commercialTrialProvisioning.update({where:{requestId:provision.requestId},data:{trialStartedAt:provision.trialStartedAt,trialEndsAt:provision.trialEndsAt}}); }
  await enroll('valid-trial',201);
  const before=await call('/snapshot');
  assert.equal(before.status,200);
  const historical=before.body.subscriptions.find(x=>x.external_id===owner.subscriptionId);
  assert.ok(historical);
  assert.ok(historical.plan_code.includes('TRIAL'));
  const heldTrial=await call('/subscription/commands',{method:'POST',key:'qa-hold-trial-'+randomUUID(),body:{
    action:'subscription.status.sync',gymId:owner.gymId,expectedSubscriptionId:owner.subscriptionId,
    commercialStatus:'suspended',entitlementStatus:'SUSPENDED',reason:'isolated-ci-suspended-trial',
  }});
  assert.equal(heldTrial.status,201);
  const paidThrough=new Date(Date.now()+30*86_400_000).toISOString();
  const command={
    action:'subscription.plan.transition',gymId:owner.gymId,
    expectedSubscriptionId:owner.subscriptionId,
    commercialStatus:'upgrade',planCode:'IRON_START',
    planVersion:versions.IRON_START,transitionKind:'UPGRADE',
    reason:'isolated-ci-simulated-confirmed-paid-transition',paidThrough,
  };
  const key='qa-four-tier-license-'+randomUUID();
  const concurrent=await Promise.all([1,2].map(()=>call('/subscription/commands',{method:'POST',body:command,key})));
  assert.ok(concurrent.every(x=>x.status===201),JSON.stringify(concurrent));
  assert.equal(concurrent.filter(x=>x.body.idempotent===false).length,1);
  assert.equal(concurrent.filter(x=>x.body.idempotent===true).length,1);
  const first=concurrent.find(x=>!x.body.idempotent);
  assert.equal(first.body.result.subscription.effectiveUntil,paidThrough);
  assert.equal(await prisma.fmCommandControlPlaneCommand.count({where:{idempotencyKey:key,status:'COMPLETED'}}),1);
  assert.equal(first.body.result.subscription.planVersion.productPlan.code,'IRON_START');
  const licensedId=first.body.result.subscription.id;
  assert.ok(licensedId&&licensedId!==owner.subscriptionId);
  const replay=await call('/subscription/commands',{method:'POST',body:command,key});
  assert.equal(replay.status,201);
  assert.equal(replay.body.idempotent,true);
  assert.equal((await call('/subscription/commands',{method:'POST',key,body:{
    ...command,planCode:'IRON_ENTERPRISE',
  }})).status,409);
  assert.equal((await call('/subscription/commands',{method:'POST',
    key:'forged-'+randomUUID(),body:{...command,gymId:randomUUID()},
  })).status,404);

  const snapshot=await call('/snapshot');
  const legacy=snapshot.body.subscriptions.find(s=>s.external_id===owner.subscriptionId);
  const paid=snapshot.body.subscriptions.find(s=>s.external_id===licensedId);
  assert.equal(legacy.status,'CANCELED');
  assert.equal(legacy.plan_code,historical.plan_code);
  assert.equal(legacy.plan_version,historical.plan_version);
  assert.equal(paid.status,'ACTIVE');
  assert.equal(paid.plan_code,'IRON_START');
  assert.equal(paid.effective_until,paidThrough);
  // The paid replacement must use its own limit, not the historical trial.
  const currentCount=await prisma.student.count({where:{gymId:owner.gymId,status:{not:'CANCELED'}}});
  assert.ok(currentCount<100);
  await prisma.student.createMany({data:Array.from({length:99-currentCount},()=>({gymId:owner.gymId,status:'ACTIVE'}))});
  await enroll('hundredth-paid',201);
  await enroll('over-paid-cap',409);
  assert.equal(await prisma.student.count({where:{gymId:owner.gymId,status:{not:'CANCELED'}}}),100);
  const entitlements=snapshot.body.entitlements.filter(e=>e.subscription_id===licensedId);
  for(const [key,amount] of Object.entries({
    'commercial.students_max':100,
    'ai.workout_monthly_max':50,
    'ai.advisory_monthly_max':100,
  })){
    assert.equal(entitlements.find(e=>e.feature_key===key)?.limit_value,amount,key);
  }
  const statusPayload={
    action:'subscription.status.sync',gymId:owner.gymId,
    expectedSubscriptionId:licensedId,commercialStatus:'suspended',
    entitlementStatus:'SUSPENDED',reason:'isolated-ci-reconcile-license',
  };
  const held=await call('/subscription/commands',{method:'POST',body:statusPayload,key:'hold-'+randomUUID()});
  assert.equal(held.status,201);
  assert.equal(held.body.result.entitlementStatus,'SUSPENDED');
  await enroll('suspended-paid',403);
  const restored=await call('/subscription/commands',{method:'POST',body:{
    ...statusPayload,commercialStatus:'active',entitlementStatus:'ACTIVE',
  },key:'resume-'+randomUUID()});
  assert.equal(restored.status,201);
  assert.equal(restored.body.result.entitlementStatus,'ACTIVE');
  await enroll('restored-paid-at-cap',409);
  // Exercise actual S2S delivery for ALL four published tiers. A successful
  // catalog GET alone does not prove the license can be provisioned correctly.
  let previousSubscriptionId=licensedId;
  let previousCode='IRON_START';
  const delivered=['IRON_START'];
  for(const code of ['IRON_GROWTH','IRON_SCALE','IRON_ENTERPRISE']){
    const next=await call('/subscription/commands',{method:'POST',
      key:'qa-four-tier-transition-'+randomUUID(),
      body:{
        action:'subscription.plan.transition',
        gymId:owner.gymId,expectedSubscriptionId:previousSubscriptionId,
        commercialStatus:'upgrade',planCode:code,planVersion:versions[code],
        transitionKind:'UPGRADE',reason:'isolated-ci-internal-no-real-payment',
      },
    });
    assert.equal(next.status,201,JSON.stringify(next.body));
    assert.equal(next.body.result.subscription.planVersion.productPlan.code,code);
    const id=next.body.result.subscription.id;
    assert.ok(id!==previousSubscriptionId);
    const current=await call('/snapshot');
    const prior=current.body.subscriptions.find(x=>x.external_id===previousSubscriptionId);
    const active=current.body.subscriptions.find(x=>x.external_id===id);
    assert.equal(prior.status,'CANCELED');
    assert.equal(prior.plan_code,previousCode);
    assert.equal(active.status,'ACTIVE');
    assert.equal(active.plan_code,code);
    assert.equal(active.plan_version,versions[code]);
    const rights=current.body.entitlements.filter(x=>x.subscription_id===id);
    for(const [key,max] of Object.entries({
      'commercial.students_max':tiers[code].students,
      'ai.workout_monthly_max':tiers[code].workout,
      'ai.advisory_monthly_max':tiers[code].advisory,
    })){
      assert.equal(rights.find(x=>x.feature_key===key)?.limit_value,max,code+':'+key);
    }
    delivered.push(code);
    previousCode=code;
    previousSubscriptionId=id;
  }
  await enroll('growth-restored-capacity',201);
  const lastSnapshot=await call('/snapshot');
  const unmodifiedLegacy=lastSnapshot.body.subscriptions.find(x=>x.external_id===owner.subscriptionId);
  assert.equal(unmodifiedLegacy.plan_code,historical.plan_code);
  assert.equal(unmodifiedLegacy.plan_version,historical.plan_version);
  assert.equal(unmodifiedLegacy.status,'CANCELED');
  console.log(JSON.stringify({event:'iron_four_tier_real_backend_contract_pass',
    tiers:Object.keys(versions).length,licensesDelivered:delivered,
    legacySubscriptionPreserved:true,realPostgresql:true,realNestHttp:true,
    verifiedS2S:true,duplicatesBlocked:true,tenantSpoofingBlocked:true,
    externalCaktoUsed:false}));
},{timeout:120000});

test.after(async()=>{ await prisma.$disconnect(); });
