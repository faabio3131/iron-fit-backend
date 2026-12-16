import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {assertDisposableCertificationDatabase}=require('../dist/src/config/disposable-sandbox.js');
assertDisposableCertificationDatabase('IRON_AI_QUOTA_RECOVERY_CERTIFICATION');
const {PrismaClient}=require('@prisma/client');
const {AiMonthlyQuotaService,AI_QUOTA_RECOVERY_GRACE_MS}=require('../dist/src/modules/ai/runtime/ai-monthly-quota.service.js');
const {AuditService}=require('../dist/src/common/audit/audit.service.js');
const db=new PrismaClient();
const service=new AiMonthlyQuotaService(db,{},new AuditService(db));
const now=new Date(), old=new Date(now.getTime()-AI_QUOTA_RECOVERY_GRACE_MS-60000), recent=new Date(now.getTime()-1000);
const tenant='ci-quota-'+randomUUID(), other='ci-quota-'+randomUUID();
const periodStart=new Date(now.getTime()-86400000),periodEnd=new Date(now.getTime()+86400000);
const requestIds=[],ids=[];
const profileId=randomUUID();
async function row(group,state,createdAt,finishedAt,tenantId=tenant,requestId=randomUUID()){
  requestIds.push(requestId);
  const r=await db.aiMonthlyConsumption.create({data:{tenantId,group,state,createdAt,finishedAt,requestId,periodStart,periodEnd}});
  ids.push(r.id);return r;
}
async function trace(r,tenantId=r.tenantId,client=db){
  await client.aiExecutionTrace.create({data:{gymId:tenantId,capability:'WORKOUT_GENERATION',providerCode:'fixture',
    modelCode:'fixture',promptKey:'workout.candidate_generation',promptVersion:1,configurationVersion:1,
    inputHash:'a'.repeat(64),status:'SUCCEEDED',latencyMs:1,requestId:r.requestId,createdAt:recent}});
}
test.before(async()=>{
  await db.gym.createMany({data:[{id:tenant,name:'Quota recovery fixture',slug:tenant},{id:other,name:'Quota foreign fixture',slug:other}]});
  await db.aiConfigurationProfile.create({data:{id:profileId,scope:'TENANT',gymId:tenant,capability:'ADVISORY',providerCode:'fixture',modelCode:'fixture',timeoutMs:1000,enabled:false,fallbackBehavior:'FAIL_CLOSED',status:'DISABLED',version:1}});
});
test.after(async()=>{
  try{
    await db.auditLog.deleteMany({where:{entity:'AiMonthlyConsumption',entityId:{in:ids},gymId:{in:[tenant,other]}}});
    await db.aiExecutionTrace.deleteMany({where:{requestId:{in:requestIds},gymId:{in:[tenant,other]}}});
    await db.aiProviderAttempt.deleteMany({where:{requestId:{in:requestIds},tenantId:{in:[tenant,other]}}});
    await db.aiMonthlyConsumption.deleteMany({where:{id:{in:ids},tenantId:{in:[tenant,other]}}});
    await db.aiConfigurationProfile.deleteMany({where:{id:profileId,gymId:tenant}});
    await db.gym.deleteMany({where:{id:{in:[tenant,other]}}});
  }finally{await db.$disconnect();}
});
test('IA-01 real PG: parallel recovery, stale no-candidate refund, committed preservation, advisory success and late fences',async()=>{
  const reserved=await row('WORKOUT','RESERVED',old,null);
  const orphan=await row('WORKOUT','CONSUMED',old,old);
  const committed=await row('WORKOUT','CONSUMED',old,old);await trace(committed);
  const active=await row('WORKOUT','CONSUMED',recent,recent);
  const foreign=await row('WORKOUT','CONSUMED',old,old);await trace(foreign,other);
  const advisory=await row('ADVISORY','RESERVED',old,null);
  const advisorySuccess=await row('ADVISORY','RESERVED',old,null);
  const finalizedAdvisory=await row('ADVISORY','CONSUMED',old,old);
  await db.aiProviderAttempt.create({data:{profileId,tenantId:tenant,requestId:advisorySuccess.requestId,ordinal:0,
    inputHash:'a'.repeat(64),providerCode:'fixture',modelCode:'fixture',promptKey:'student.chat',promptVersion:1,
    status:'SUCCEEDED',createdAt:old,completedAt:recent}});
  await Promise.all([service.reconcileStaleReservations(now),service.reconcileStaleReservations(now)]);
  await service.reconcileStaleReservations(now);
  const current=new Map((await db.aiMonthlyConsumption.findMany({where:{id:{in:ids}}})).map(r=>[r.id,r.state]));
  for(const r of [reserved,orphan,foreign,advisory,advisorySuccess])assert.equal(current.get(r.id),'RELEASED');
  for(const r of [committed,active,finalizedAdvisory])assert.equal(current.get(r.id),'CONSUMED');
  assert.equal((await db.aiProviderAttempt.findFirstOrThrow({where:{tenantId:tenant,requestId:advisorySuccess.requestId}})).status,'SUCCEEDED');
  const audits=await db.auditLog.findMany({where:{gymId:tenant,action:'AI_QUOTA_RESERVATION_RECONCILED',entityId:{in:ids}}});
  assert.equal(audits.length,5);assert.equal(new Set(audits.map(a=>a.entityId)).size,5);
  const releasedAdvisory=audits.find(a=>a.entityId===advisorySuccess.id);
  assert.ok(releasedAdvisory);
  await assert.rejects(service.finalize(tenant,'WORKOUT_GENERATION',reserved.requestId,periodStart,true),/expirada/);
  await assert.rejects(db.$transaction(tx=>service.fenceWorkoutCandidate(tenant,orphan.requestId,periodStart,tx)),/não está disponível/);
  await db.$transaction(tx=>service.fenceWorkoutCandidate(tenant,active.requestId,periodStart,tx));
  assert.equal((await db.aiMonthlyConsumption.findUnique({where:{id:active.id}})).state,'CONSUMED');
});

test('IA-01 real PG: committed candidate fence wins over concurrent stale recovery',async()=>{
  const candidate=await row('WORKOUT','CONSUMED',recent,recent);
  let acquired, release;
  const locked=new Promise(resolve=>{acquired=resolve;});
  const hold=new Promise(resolve=>{release=resolve;});
  // Advance only the recovery cutoff to force contention while the real-time
  // candidate fence is still eligible. All rows belong to disposable CI.
  const futureCutoff=new Date(Date.now()+AI_QUOTA_RECOVERY_GRACE_MS+60_000);
  const writer=db.$transaction(async tx=>{
    await service.fenceWorkoutCandidate(tenant,candidate.requestId,periodStart,tx);
    acquired();
    await hold;
    await trace(candidate,tenant,tx);
  },{timeout:20_000});
  try{
    await Promise.race([locked,writer.then(()=>{throw new Error('candidate transaction ended before lock');})]);
    await service.reconcileStaleReservations(futureCutoff);
  }finally{release();await writer;}
  await service.reconcileStaleReservations(futureCutoff);
  assert.equal((await db.aiMonthlyConsumption.findUniqueOrThrow({where:{id:candidate.id}})).state,'CONSUMED');
  assert.equal(await db.auditLog.count({where:{gymId:tenant,entityId:candidate.id,action:'AI_QUOTA_RESERVATION_RECONCILED'}}),0);
},{timeout:30_000});
