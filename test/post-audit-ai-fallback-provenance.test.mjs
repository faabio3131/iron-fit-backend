import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const { AiPersistenceService }=require('../dist/src/modules/ai/ai-persistence.service.js');
const input={requestId:'req',tenantId:'gym-a',capability:'WORKOUT_GENERATION',
  providerCode:'gemini',modelCode:'gemini-approved',configurationProfileId:'profile',configurationScope:'TENANT',
  configurationVersion:1,promptKey:'workout',promptVersion:1,inputHash:'a'.repeat(64),outputHash:'b'.repeat(64),
  status:'SUCCEEDED',flags:[],latencyMs:1};
const profile={scope:'TENANT',gymId:'gym-a',capability:'WORKOUT_GENERATION',version:1,providerCode:'openai',
  modelCode:'primary',fallbackBehavior:'ADVISORY_FALLBACK',fallbackTargets:[{providerCode:'gemini',modelCode:'gemini-approved'}]};
test('fallback provenance uses only exact authorized provider/model and profile version',async()=>{
  for(const [patch,trace,accepted] of [
    [{},{},true],
    [{fallbackBehavior:'FAIL_CLOSED'},{},false],
    [{},{modelCode:'unapproved'},false],
    [{gymId:'gym-b'},{},false],
    [{},{configurationVersion:2},false],
    [{fallbackTargets:[null,'gemini']},{},false],
    [{},{providerCode:'openai',modelCode:'primary'},true],
  ]){
    let writes=0,audits=0;
    const tx={aiExecutionTrace:{findUnique:async()=>null,create:async({data})=>{writes++;return {id:'trace',...data}}},
      aiConfigurationProfile:{findUnique:async()=>({...profile,...patch})}};
    const svc=new AiPersistenceService({$transaction:async()=>{throw new Error('unexpected nested transaction')}},{record:async(_,client)=>{assert.equal(client,tx);audits++;}});
    const call=()=>svc.recordExecution({...input,...trace},tx,true);
    if(accepted){assert.equal((await call()).providerCode,({...input,...trace}).providerCode);assert.equal(writes,1);assert.equal(audits,1);}
    else{await assert.rejects(call,/proveniência/);assert.equal(writes,0);assert.equal(audits,0);}
  }
});
