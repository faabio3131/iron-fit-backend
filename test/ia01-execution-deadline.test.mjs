import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {AiProviderExecutionService,AI_EXECUTION_DEADLINE_MS}=require('../dist/src/modules/ai/runtime/ai-provider-execution.service.js');
const {AI_QUOTA_RECOVERY_GRACE_MS}=require('../dist/src/modules/ai/runtime/ai-monthly-quota.service.js');

function fixture(expireAt){
  let now=1,providerCalls=0,reserves=0,completions=[],finalizations=[];
  const periodStart=new Date('2026-12-01T00:00:00.000Z');
  const config={enabled:true,status:'ACTIVE',capability:'ADVISORY',scope:'TENANT',tenantId:'gym-a',budgetUnits:10,
    providerCode:'fixture',modelCode:'fixture',secretReference:'fixture-ref',timeoutMs:1000,fallbackBehavior:'FAIL_CLOSED',version:1};
  const expire=stage=>{if(stage===expireAt)now+=AI_EXECUTION_DEADLINE_MS;};
  const svc=new AiProviderExecutionService(
    {resolve:async()=>{expire('config');return {available:true,profileId:'profile',configuration:config};}},
    {resolve:()=>({providerCode:'fixture',requiresCredential:true,execute:async()=>{providerCalls++;return {status:'SUCCEEDED',output:{ok:true},flags:[]};}})},
    {resolveForExecution:async()=>{expire('secret');return {available:true,credential:{},connectionId:'fixture'};}},
    {reserve:async()=>{reserves++;expire('ledger');return 'attempt';},complete:async(...args)=>{completions.push(args);expire('complete');}},
    {reserve:async()=>{expire('quota');return {allowed:true,periodStart};},finalize:async(...args)=>{finalizations.push(args);}},
  );
  svc.now=()=>now;
  const request={capability:'ADVISORY',context:{tenantId:'gym-a',requestId:'request'},payload:{}};
  return {svc,request,read:()=>({providerCalls,reserves,completions,finalizations})};
}
test('overall AI deadline is shorter than recovery grace and fences delayed pre-provider work',async()=>{
  assert.ok(AI_EXECUTION_DEADLINE_MS < AI_QUOTA_RECOVERY_GRACE_MS);
  for(const stage of ['quota','config','secret','ledger']){
    const f=fixture(stage);
    const result=await f.svc.execute(f.request);
    assert.equal(result.failureCategory,'TIMEOUT');
    const state=f.read();
    assert.equal(state.providerCalls,0);
    assert.equal(state.reserves,stage==='ledger'?1:0);
    assert.equal(state.completions.length,stage==='ledger'?1:0);
    if(stage==='ledger')assert.equal(state.completions[0][1].status,'FAILED');
    assert.equal(state.finalizations.length,1);
    assert.equal(state.finalizations[0][4],false);
  }
});
test('successful provider is never replayed after a late ledger completion',async()=>{
  const f=fixture('complete');
  const result=await f.svc.execute(f.request);
  assert.equal(result.failureCategory,'TIMEOUT');
  const state=f.read();
  assert.equal(state.providerCalls,1);
  assert.equal(state.completions[0][1].status,'SUCCEEDED');
  assert.equal(state.finalizations[0][4],false);
});

test('late provider reply after actual timeout never delivers output or changes commercial finalization', async()=>{
  const f=fixture();
  const original=f.svc.configurations.resolve;
  f.svc.configurations.resolve=async(...args)=>{
    const resolved=await original(...args);
    return {...resolved,configuration:{...resolved.configuration,timeoutMs:100}};
  };
  let completeProvider, signal, calls=0;
  f.svc.providers.resolve=()=>({providerCode:'fixture',requiresCredential:true,execute:(_req,_config,runtime)=>{
    calls++;signal=runtime.signal;
    return new Promise(resolve=>{completeProvider=resolve;});
  }});
  const result=await f.svc.execute(f.request);
  assert.equal(result.failureCategory,'TIMEOUT');
  assert.equal(result.output,undefined);
  assert.equal(signal.aborted,true);
  assert.equal(calls,1);
  assert.equal(f.read().finalizations.length,1);
  assert.equal(f.read().finalizations[0][4],false);
  assert.equal(f.read().completions.length,1);
  assert.equal(f.read().completions[0][1].failureCategory,'TIMEOUT');
  assert.equal(f.read().completions[0][1].usage,undefined);
  completeProvider({status:'SUCCEEDED',output:{late:true},usage:{inputTokens:3,outputTokens:4},flags:[]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,1);
  assert.equal(f.read().finalizations.length,1);
  assert.equal(f.read().completions.length,1);
});

test('quota finalization failure denies the result with a normalized flag and never retries provider',async()=>{
  const {ConflictException}=require('@nestjs/common');
  for(const [error,flag] of [[new ConflictException('fixture conflict'),'AI_QUOTA_FINALIZATION_CONFLICT'],
    [new Error('fixture database failure'),'AI_QUOTA_FINALIZATION_UNAVAILABLE']]){
    const f=fixture();
    let finalizes=0;
    f.svc.monthlyQuota.finalize=async()=>{finalizes++;throw error;};
    const result=await f.svc.execute(f.request);
    assert.equal(result.status,'UNAVAILABLE');
    assert.deepEqual(result.flags,[flag]);
    assert.equal(result.output,undefined);
    assert.equal(result.quotaPeriodStart,undefined);
    assert.equal(f.read().providerCalls,1);
    assert.equal(finalizes,1);
    assert.equal(f.read().completions[0][1].status,'SUCCEEDED');
  }
});
