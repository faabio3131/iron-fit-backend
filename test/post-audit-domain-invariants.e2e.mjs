import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {PrismaClient}=require('@prisma/client');
const u=new URL(process.env.DATABASE_URL||'');
assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&u.pathname==='/iron_ci'&&u.search==='?schema=public','disposable iron_ci required');
const prisma=new PrismaClient();
const rollback=new Error('FIXTURE_ROLLBACK');
const fingerprint=()=>createHash('sha256').update(randomUUID()).digest('hex');
async function isolated(fn){
  try{await prisma.$transaction(async tx=>{await fn(tx);throw rollback;},{timeout:30000});}
  catch(e){if(e!==rollback)throw e;}
}
test.after(async()=>prisma.$disconnect());
test('CN7 PostgreSQL accepts both governed YouTube policy modes and rejects unknown mode', async()=>{
  async function create(tx,policyMode){
    const gym=await tx.gym.create({data:{name:'CI Domain',slug:'ci-'+randomUUID()}});
    const actor=await tx.user.create({data:{email:randomUUID()+'@example.invalid',name:'CI fixture',passwordHash:'synthetic-unusable'}});
    const exercise=await tx.exercise.create({data:{name:'CI '+randomUUID()}});
    return tx.creatorContentUsageSession.create({data:{gymId:gym.id,actorUserId:actor.id,audienceRole:'OWNER',
      exerciseId:exercise.id,resolutionKey:randomUUID(),deliveryKind:'EXTERNAL_REFERENCE',
      policyMode,externalReferenceSource:'Exercise.videoUrl',targetFingerprint:fingerprint()}});
  }
  await isolated(async tx=>{assert.equal((await create(tx,'YOUTUBE_EXTERNAL')).policyMode,'YOUTUBE_EXTERNAL');assert.equal((await create(tx,'YOUTUBE_ONLY')).policyMode,'YOUTUBE_ONLY');});
  await assert.rejects(isolated(tx=>create(tx,'UNKNOWN')), /CN7_usage_policy_mode_check/);
});
test('Fiscal active external scope is unique per environment without forbidding inactive history',async()=>{
  async function setup(tx){
    const a=await tx.gym.create({data:{name:'CI Fiscal A',slug:'ci-'+randomUUID()}});
    const b=await tx.gym.create({data:{name:'CI Fiscal B',slug:'ci-'+randomUUID()}});
    const data={environment:'HOMOLOG',externalTenantId:randomUUID(),externalUnitId:randomUUID()};
    await tx.fiscalScopeBinding.create({data:{...data,gymId:a.id,active:true}});
    return {b,data};
  }
  await isolated(async tx=>{const {b,data}=await setup(tx);await tx.fiscalScopeBinding.create({data:{...data,gymId:b.id,active:false}});await tx.fiscalScopeBinding.create({data:{...data,gymId:b.id,environment:'DEV',active:true}});});
  await assert.rejects(isolated(async tx=>{const {b,data}=await setup(tx);await tx.fiscalScopeBinding.create({data:{...data,gymId:b.id,active:true}});}),e=>e.code==='P2002');
});
async function certifiedMapping(tx){
  const grant=await tx.creatorRightsGrant.create({data:{scope:'GLOBAL',relationKind:'IRON_OWNED'}});
  const content=await tx.creatorContent.create({data:{scope:'GLOBAL',canonicalKey:'ci-'+randomUUID(),title:'CI fixture',relationKind:'IRON_OWNED',rightsGrantId:grant.id,fingerprint:fingerprint(),lifecycleStatus:'ACTIVE',activatedAt:new Date()}});
  const asset=await tx.creatorMediaAsset.create({data:{contentId:content.id,kind:'VIDEO',integritySha256:fingerprint(),mimeType:'video/mp4'}});
  const version=await tx.creatorContentVersion.create({data:{contentId:content.id,version:1,mediaAssetId:asset.id,editorialTitle:'CI certified',status:'APPROVED',reviewedAt:new Date(),fingerprint:fingerprint()}});
  const exercise=await tx.exercise.create({data:{name:'CI '+randomUUID()}});
  const mapping=await tx.creatorExerciseContentMapping.create({data:{scope:'GLOBAL',exerciseId:exercise.id,contentId:content.id,mediaAssetId:asset.id,status:'PUBLISHED',publishedAt:new Date(),fingerprint:fingerprint()}});
  return {content,asset,version,mapping};
}
test('CN6 rejects direct suspension or version invalidation with a published mapping',async()=>{
  for(const operation of ['suspend','supersede']){
    await assert.rejects(isolated(async tx=>{
      const {content,version}=await certifiedMapping(tx);
      if(operation==='suspend')await tx.creatorContent.update({where:{id:content.id},data:{lifecycleStatus:'SUSPENDED',suspendedAt:new Date(),lifecycleReason:'CI test'}});
      else await tx.creatorContentVersion.update({where:{id:version.id},data:{status:'SUPERSEDED'}});
      await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
    }), /CN6 published mapping requires certified active content/);
  }
});
test('CN6 audited transaction may replace approved version of the same asset or unpublish before suspension',async()=>{
  await isolated(async tx=>{
    const {content,asset,version,mapping}=await certifiedMapping(tx);
    await tx.creatorContentVersion.update({where:{id:version.id},data:{status:'SUPERSEDED'}});
    await tx.creatorContentVersion.create({data:{contentId:content.id,version:2,mediaAssetId:asset.id,editorialTitle:'CI new version',status:'APPROVED',reviewedAt:new Date(),fingerprint:fingerprint()}});
    await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
    assert.equal((await tx.creatorExerciseContentMapping.findUnique({where:{id:mapping.id}})).status,'PUBLISHED');
    await tx.creatorExerciseContentMapping.update({where:{id:mapping.id},data:{status:'UNPUBLISHED',unpublishedAt:new Date(),unpublishReason:'CN6_CONTENT_SUSPENDED'}});
    await tx.creatorContent.update({where:{id:content.id},data:{lifecycleStatus:'SUSPENDED',suspendedAt:new Date(),lifecycleReason:'CI test'}});
    await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
  });
});
