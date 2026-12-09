import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {StudentsService}=require('../dist/src/modules/students/students.service.js');

function harness(code, entitlement) {
  const queries=[];
  const prisma={
    tenantProductSubscription:{
      findFirst:async query=>{queries.push(query);return {
        id:'sub-1',planVersion:{productPlan:{code}},
      };},
    },
    commercialTrialProvisioning:{findFirst:async()=>null},
  };
  const entitlements={resolveFeature:async(gym,key)=>{
    assert.equal(gym,'gym-one');
    assert.equal(key,'commercial.students_max');
    return {subscriptionId:'sub-1',...entitlement};
  }};
  return {service:new StudentsService(prisma,{},entitlements),queries};
}

test('commercial START and ENTERPRISE student caps come from canonical plan entitlement',async()=>{
 for(const [code,max] of [['IRON_START',100],['IRON_GROWTH',300],['IRON_SCALE',700],['IRON_ENTERPRISE',1500]]) {
  const {service}=harness(code,{kind:'LIMIT',source:'PLAN_ENTITLEMENT',value:max});
  assert.deepEqual(await service.activeStudentLimit('gym-one'),{max,isTrial:false});
 }
});

test('new four-tier student enrollment fails closed on missing or noncanonical cap',async()=>{
 for(const entitlement of [
  {kind:'LIMIT',source:'FAIL_CLOSED_DEFAULT',value:0},
  {kind:'LIMIT',source:'TENANT_CONFIGURATION',value:1500},
  {kind:'FEATURE',source:'PLAN_ENTITLEMENT',value:true},
  {kind:'LIMIT',source:'PLAN_ENTITLEMENT',value:null},
 ]) {
  const {service}=harness('IRON_ENTERPRISE',entitlement);
  await assert.rejects(()=>service.activeStudentLimit('gym-one'),/Limite de alunos do plano não configurado/);
 }
});

test('historical IRON_V1 subscriptions are not assigned a new paid-student cap',async()=>{
 const {service,queries}=harness('IRON_V1',{});
 assert.equal(await service.activeStudentLimit('gym-one'),null);
 assert.equal(queries.length,1);
});

test('enrollment checks commercial active tenant, not a user-supplied plan name',async()=>{
 const {service,queries}=harness('IRON_START',{kind:'LIMIT',source:'PLAN_ENTITLEMENT',value:100});
 await service.activeStudentLimit('gym-one');
 assert.equal(queries[0].where.gymId,'gym-one');
 assert.equal(queries[0].where.status,'ACTIVE');
 assert.deepEqual(queries[0].where.OR,[{effectiveUntil:null},{effectiveUntil:{gt:queries[0].where.effectiveFrom.lte}}]);
});

function commercialHarness({active = null, provisioning = null, history = null, entitlement = {}, count = 0} = {}) {
  const reads = [], writes = [];
  const tx = {
    gym: {findFirst:async()=>({id:'gym-one'})},
    tenantProductSubscription: { findFirst: async query => {
      reads.push(query);
      assert.equal(query.where.gymId, 'gym-one');
      return query.where.status === 'ACTIVE' ? active : history;
    }},
    commercialTrialProvisioning: { findFirst: async ({where}) => {
      assert.deepEqual(where,{gymId:'gym-one'}); return provisioning;
    }},
    student: { count: async ({where}) => {
      assert.deepEqual(where,{gymId:'gym-one',status:{not:'CANCELED'}}); writes.push('count'); return count;
    }},
    user: { create: async () => { writes.push('user'); assert.fail('denied path must not create user'); }},
  };
  const prisma = {
    gym: {findFirst:async()=>({id:'gym-one',active:true})},
    student: {findFirst:async()=>null},
    user: {findUnique:async()=>null},
    role: {findUnique:async()=>({id:'student-role'})},
    $transaction: async (fn, options) => {
      assert.equal(options.isolationLevel,'Serializable'); return fn(tx);
    },
  };
  const entitlements = {resolveFeature:async(gym,key,db)=>{
    assert.equal(gym,'gym-one'); assert.equal(db,tx); reads.push(key);
    return {subscriptionId:active?.id,...entitlement};
  }};
  return {service:new StudentsService(prisma,{},entitlements),tx,prisma,reads,writes};
}

const trial = {subscriptionId:'trial-1',trialEndsAt:new Date('2099-01-01T00:00:00Z')};
const trialActive = {id:'trial-1',effectiveUntil:trial.trialEndsAt,planVersion:{productPlan:{code:'IRON_V1_TRIAL'}}};
const paidActive = {id:'paid-1',effectiveUntil:null,planVersion:{productPlan:{code:'IRON_START'}}};

test('expired or suspended commercial trial cannot turn absence of a license into unlimited enrollment',async()=>{
  for(const provisioning of [trial,{...trial,trialEndsAt:new Date(0)}]){
    const h=commercialHarness({provisioning});
    await assert.rejects(()=>h.service.create({name:'Blocked',email:'blocked@example.test'},'gym-one'),e=>e.getStatus()===403);
    assert.deepEqual(h.writes,[]);
  }
  const expired=commercialHarness({active:trialActive,provisioning:{...trial,trialEndsAt:new Date(0)}});
  await assert.rejects(()=>expired.service.activeStudentLimit('gym-one',expired.tx),e=>e.getStatus()===403);
  const invalid=commercialHarness({active:{...trialActive,effectiveUntil:null},provisioning:trial});
  await assert.rejects(()=>invalid.service.activeStudentLimit('gym-one',invalid.tx),e=>e.getStatus()===403);
});

test('metered subscription history without an effective grant blocks enrollment even without trial provenance',async()=>{
  const h=commercialHarness({history:{id:'expired-paid'}});
  await assert.rejects(()=>h.service.create({name:'Blocked',email:'blocked@example.test'},'gym-one'),e=>e.getStatus()===403);
  assert.deepEqual(h.writes,[]);
});

test('trial provenance selects trial cap and paid replacement selects its own canonical cap',async()=>{
  const t=commercialHarness({active:trialActive,provisioning:trial,entitlement:{kind:'LIMIT',source:'PLAN_ENTITLEMENT',value:15},count:15});
  await assert.rejects(()=>t.service.create({name:'Limit',email:'limit@example.test'},'gym-one'),/Trial limitado a 15 alunos/);
  assert.ok(t.reads.includes('commercial.trial_students_max'));
  assert.deepEqual(t.writes,['count']);
  const p=commercialHarness({active:paidActive,provisioning:{...trial,trialEndsAt:new Date(0)},entitlement:{kind:'LIMIT',source:'PLAN_ENTITLEMENT',value:100},count:100});
  await assert.rejects(()=>p.service.create({name:'Limit',email:'limit@example.test'},'gym-one'),/Plano limitado a 100 alunos ativos/);
  assert.ok(p.reads.includes('commercial.students_max'));
  assert.deepEqual(p.writes,['count']);
});

test('enrollment refuses inconsistent entitlement subscription and never uses the earlier grant on a retry',async()=>{
  const wrong=commercialHarness({active:paidActive,entitlement:{subscriptionId:'other-sub',kind:'LIMIT',source:'PLAN_ENTITLEMENT',value:100}});
  await assert.rejects(()=>wrong.service.activeStudentLimit('gym-one',wrong.tx),e=>e.getStatus()===503);
  const {Prisma}=require('@prisma/client');
  const h=commercialHarness({active:paidActive,provisioning:trial,entitlement:{kind:'LIMIT',source:'PLAN_ENTITLEMENT',value:100},count:99});
  let attempt=0;
  h.tx.student.count=async()=>{
    if(attempt===1)throw new Prisma.PrismaClientKnownRequestError('serialization conflict',{code:'P2034',clientVersion:'6.19.3'});
    assert.fail('suspended license cannot reach count after retry');
  };
  h.prisma.$transaction=async fn=>{attempt++;return fn(h.tx);};
  h.tx.tenantProductSubscription.findFirst=async query=>query.where.status==='ACTIVE'&&attempt===1?paidActive:null;
  await assert.rejects(()=>h.service.create({name:'Retry',email:'retry@example.test'},'gym-one'),e=>e.getStatus()===403);
  assert.equal(attempt,2);
  assert.deepEqual(h.writes,[]);
});
