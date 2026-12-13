import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {FmCommandControlPlaneService}=require('../dist/src/modules/fm-command/fm-command-control-plane.service.js');

function fixture(count=3,{overflow=false,orphan=false}={}) {
  const records=Array.from({length:count},(_,i)=>({id:`gym-${String(i).padStart(3,'0')}`,name:'Fixture',slug:'fixture-'+i,active:i%2===0,createdAt:new Date('2026-12-01T00:00:00.000Z')}));
  const calls=[];
  const service=new FmCommandControlPlaneService({
    $transaction:async(fn,options)=>{
      assert.equal(options.isolationLevel,'RepeatableRead');
      return fn({
        gym:{findMany:async(args)=>{
          calls.push(args);
          return records.filter(row=>(!args.where.id||row.id>args.where.id.gt)&&row.createdAt<=args.where.createdAt.lte).slice(0,args.take);
        }},
        $queryRaw:async()=>[{exists:orphan}],
        commercialTrialProvisioning:{findMany:async(args)=>{
          assert.ok(Array.isArray(args.where.gymId.in));
          return overflow?Array.from({length:args.take},()=>({})):args.where.gymId.in.map(id=>({
            gymId:id,requestId:'trial-'+id,subscriptionId:'sub-'+id,
            trialStartedAt:new Date('2026-12-01T00:00:00.000Z'),
            trialEndsAt:new Date('2099-01-01T00:00:00.000Z'),
            createdAt:new Date('2026-12-01T00:00:00.000Z'),
          }));
        }},
        commercialOnboardingCheckpoint:{findMany:async(args)=>{assert.ok(Array.isArray(args.where.gymId.in));return []}},
        tenantProductSubscription:{findMany:async(args)=>{assert.ok(Array.isArray(args.where.gymId.in));return []}},
      });
    },
  },{},{});
  return {service,calls};
}

test('D-03 FMCC: bounded tenant traversal and page-local facts, stable anchor',async()=>{
  const {service,calls}=fixture();
  const first=await service.snapshotPage('2');
  assert.equal(first.customers.length,2);
  assert.equal(first.trials.length,2);
  assert.equal(first.summary.customers,2);
  assert.equal(first.page.summary_scope,'PAGE');
  assert.ok(first.page.next_cursor);
  const second=await service.snapshotPage('2',first.page.next_cursor);
  assert.equal(second.customers.length,1);
  assert.equal(second.page.next_cursor,null);
  assert.equal(second.as_of,first.as_of);
  assert.equal(calls[0].take,3);
  assert.equal(calls[1].where.id.gt,first.customers[1].tenant_id);
  assert.deepEqual([...first.customers,...second.customers].map(row=>row.tenant_id),['gym-000','gym-001','gym-002']);
});

test('D-03 FMCC: legacy returns complete data only; malformed/overflow/orphan requests fail closed',async()=>{
  const {service}=fixture();
  assert.equal((await service.snapshot()).summary.customers,3);
  assert.equal('page' in await service.snapshot(),false);
  await assert.rejects(fixture(101).service.snapshot(),e=>e.getStatus()===503);
  for(const value of ['0','-1','101','1.5','01',' 2','1e2'])await assert.rejects(service.snapshotPage(value),e=>e.getStatus()===400);
  for(const cursor of ['', '!!!!', 'a'.repeat(513), Buffer.from(JSON.stringify(['2000-01-01T00:00:00.000Z','gym-000'])).toString('base64url')])await assert.rejects(service.snapshotPage('2',cursor),e=>e.getStatus()===400);
  await assert.rejects(fixture(1,{overflow:true}).service.snapshotPage('1'),e=>e.getStatus()===503);
  await assert.rejects(fixture(1,{orphan:true}).service.snapshotPage('1'),e=>e.getStatus()===503);
});
