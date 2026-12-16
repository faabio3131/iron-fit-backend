import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {AiQuotaRecoveryService}=require('../dist/src/modules/ai/runtime/ai-quota-recovery.service.js');

test('quota recovery flag, nonoverlapping cycles and sanitized stale-row operational signal',async()=>{
  const previous=process.env.IRON_AI_QUOTA_RECOVERY_ENABLED;
  const warnings=[];
  let calls=0, finish;
  const service=new AiQuotaRecoveryService({reconcileStaleReservations:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}});
  service.logger={warn:message=>warnings.push(message)};
  try {
    process.env.IRON_AI_QUOTA_RECOVERY_ENABLED='false';
    service.onModuleInit();
    await service.runCycle();
    assert.equal(calls,0);
    assert.equal(service.timer,null);
    assert.match(warnings[0],/AI_QUOTA_RECOVERY_DISABLED/);
    process.env.IRON_AI_QUOTA_RECOVERY_ENABLED='true';
    const cycle=service.runCycle();
    await service.runCycle();
    assert.equal(calls,1);
    finish({scanned:2,released:1,consumed:1});
    await cycle;
    assert.deepEqual(JSON.parse(warnings[1]),{event:'AI_QUOTA_RECOVERY_STALE',scanned:2,released:1,consumed:1});
  }finally{
    service.onModuleDestroy();
    if(previous===undefined)delete process.env.IRON_AI_QUOTA_RECOVERY_ENABLED;
    else process.env.IRON_AI_QUOTA_RECOVERY_ENABLED=previous;
  }
});
