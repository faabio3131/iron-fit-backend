import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {assertDisposableCertificationDatabase}=require('../dist/src/config/disposable-sandbox.js');
assertDisposableCertificationDatabase('IRON_B04_READ_CERTIFICATION');
const {PrismaClient}=require('@prisma/client');
const {FinancialService}=require('../dist/src/modules/financial/financial.service.js');
const {FmCommandControlPlaneService}=require('../dist/src/modules/fm-command/fm-command-control-plane.service.js');
const db=new PrismaClient();
test.after(()=>db.$disconnect());

test('B04-01 real PostgreSQL FK rejects orphan trials and destructive gym removal',async()=>{
  const gymId='b04-fk-'+randomUUID(),trialId=randomUUID();
  const start=new Date(), end=new Date(start.getTime()+86400000);
  const data={requestId:trialId,requestFingerprint:'fixture-'+trialId,userId:randomUUID(),
    gymId,subscriptionId:randomUUID(),trialStartedAt:start,trialEndsAt:end};
  const fk=await db.$queryRaw`
    SELECT convalidated,confdeltype::text AS confdeltype FROM pg_constraint
    WHERE conname='CommercialTrialProvisioning_gymId_fkey'
      AND conrelid='"CommercialTrialProvisioning"'::regclass AND contype='f'
  `;
  assert.equal(fk.length,1);
  assert.equal(fk[0].convalidated,true);
  assert.equal(fk[0].confdeltype,'r');
  await assert.rejects(db.commercialTrialProvisioning.create({data}),e=>e.code==='P2003');
  await db.gym.create({data:{id:gymId,slug:gymId,name:'B04 FK fixture'}});
  try{
    await db.commercialTrialProvisioning.create({data});
    await assert.rejects(db.gym.delete({where:{id:gymId}}),e=>(
      e.code==='P2003'||(e.name==='PrismaClientUnknownRequestError'&&
        /code: "23001"/.test(e.message)&&/CommercialTrialProvisioning_gymId_fkey/.test(e.message))
    ));
    assert.equal(await db.commercialTrialProvisioning.count({where:{requestId:trialId,gymId}}),1);
  }finally{
    await db.commercialTrialProvisioning.deleteMany({where:{requestId:trialId,gymId}});
    await db.gym.deleteMany({where:{id:gymId}});
  }
});

function flatten(node){return [node,...(node.Plans??[]).flatMap(flatten)];}
function assertOrderedPlan(rows,index){
  assert.equal(rows.length,1);
  let value=rows[0]['QUERY PLAN'];
  if(typeof value==='string')value=JSON.parse(value);
  const nodes=flatten(value[0].Plan);
  assert.ok(nodes.some(node=>node['Index Name']===index),JSON.stringify(nodes));
  assert.ok(!nodes.some(node=>['Sort','Incremental Sort'].includes(node['Node Type'])),JSON.stringify(nodes));
  console.log(JSON.stringify({event:'B04_POSTGRES_EXPLAIN',index,executionMs:value[0]['Execution Time'],
    rows:value[0].Plan['Actual Rows'],sharedHitBlocks:value[0].Plan['Shared Hit Blocks']??null,
    sharedReadBlocks:value[0].Plan['Shared Read Blocks']??null}));
}

test('B04-02 real PostgreSQL natural planner and keyset traversal with equal dates, nulls and tenant isolation',async()=>{
  const prefix='b04-'+randomUUID();
  const gyms=Array.from({length:12},(_,i)=>({id:prefix+'-g'+i,slug:prefix+'-g'+i,name:'B04 plan fixture'}));
  const students=gyms.flatMap(g=>Array.from({length:8},(_,i)=>({id:g.id+'-s'+i,gymId:g.id})));
  const target=gyms[0].id, student=students[0].id;
  const rollback=new Error('B04_FIXTURE_ROLLBACK');
  try{
    await db.$transaction(async tx=>{
      await tx.gym.createMany({data:gyms});
      await tx.student.createMany({data:students});
      await tx.$executeRaw`
        INSERT INTO "Charge" ("id","gymId","studentId","amount","dueDate")
        SELECT s."id"||'-c'||n::text,s."gymId",s."id",100,
          CASE WHEN n%5=0 THEN NULL ELSE TIMESTAMP '2026-12-01' + (n%31)*INTERVAL '1 day' END
        FROM "Student" s CROSS JOIN generate_series(1,300) n
        WHERE s."gymId" LIKE ${prefix+'-%'}
      `;
      await tx.$executeRaw`ANALYZE "Charge"`;
      const defs=await tx.$queryRaw`
        SELECT indexname,indexdef FROM pg_indexes WHERE tablename='Charge'
        AND indexname IN ('Charge_gymId_dueDate_ordered_idx','Charge_gymId_studentId_dueDate_ordered_idx')
      `;
      assert.equal(defs.length,2);
      for(const d of defs)assert.match(d.indexdef,/"dueDate" DESC NULLS LAST, id DESC|"dueDate" DESC NULLS LAST, "id" DESC/);
      assertOrderedPlan(await tx.$queryRaw`
        EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON)
        SELECT "id","dueDate" FROM "Charge" WHERE "gymId"=${target}
        ORDER BY "dueDate" DESC NULLS LAST,"id" DESC LIMIT 50
      `,'Charge_gymId_dueDate_ordered_idx');
      assertOrderedPlan(await tx.$queryRaw`
        EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON)
        SELECT "id","dueDate" FROM "Charge" WHERE "gymId"=${target} AND "studentId"=${student}
        ORDER BY "dueDate" DESC NULLS LAST,"id" DESC LIMIT 50
      `,'Charge_gymId_studentId_dueDate_ordered_idx');
      const service=new FinancialService(tx);
      const expected=await tx.$queryRaw`
        SELECT "id" FROM "Charge" WHERE "gymId"=${target} AND "studentId"=${student}
        ORDER BY "dueDate" DESC NULLS LAST,"id" DESC
      `;
      const seen=[];
      let cursor;
      for(let i=0;i<12;i++){
        const page=await service.findChargesPage(target,{studentId:student},{limit:'37',cursor});
        seen.push(...page.items.map(row=>row.id));
        if(i===0){
          assert.ok(page.nextCursor);
          await assert.rejects(service.findChargesPage(gyms[1].id,{studentId:student},{limit:'37',cursor:page.nextCursor}),/Cursor/);
        }
        cursor=page.nextCursor??undefined;
        if(!cursor)break;
      }
      assert.equal(cursor,undefined);
      assert.deepEqual(seen,expected.map(row=>row.id));
      assert.equal(seen.length,300);
      throw rollback;
    },{timeout:45_000});
    assert.fail('fixture transaction must roll back');
  }catch(error){if(error!==rollback)throw error;}
  assert.equal(await db.gym.count({where:{id:{in:gyms.map(g=>g.id)}}}),0);
},{timeout:60_000});

test('B04-04 real PostgreSQL snapshot distinguishes cohort anchor and page observation time',async()=>{
  const ids=[1,2].map(()=> 'b04-time-'+randomUUID());
  await db.gym.createMany({data:ids.map(id=>({id,slug:id,name:'B04 temporal fixture'}))});
  try{
    const service=new FmCommandControlPlaneService(db,{},{});
    const first=await service.snapshotPage('1');
    assert.ok(Date.parse(first.page.read_at)>=Date.parse(first.as_of));
    assert.ok(first.page.next_cursor);
    await new Promise(resolve=>setTimeout(resolve,15));
    const second=await service.snapshotPage('1',first.page.next_cursor);
    assert.equal(second.as_of,first.as_of);
    assert.ok(Date.parse(second.page.read_at)>=Date.parse(first.page.read_at));
    assert.ok(second.customers.every(row=>!first.customers.some(old=>old.tenant_id===row.tenant_id)));
  }finally{await db.gym.deleteMany({where:{id:{in:ids}}});}
});
