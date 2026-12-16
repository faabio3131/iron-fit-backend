import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Prisma } = require('@prisma/client');
const { AiWorkoutCandidateService } = require('../dist/src/modules/ai/ai-workout-candidate.service.js');

const identity = { id: 'professional-1', activeGymId: 'gym-1' };
const request = { studentId: 'student-1', requestId: 'req-c03-1', instructions: 'Treino de resistência' };
const exerciseId = 'e9ce9011-b8d3-4bde-a926-3c030e2500b7';

function harness(output, options = {}) {
  const events = { traces: [], workouts: [], audits: [], providerCalls: 0, transactionAttempts: 0, quotaRefunds: [] };
  const service = new AiWorkoutCandidateService(
    { aiExecutionTrace:{findUnique:async()=>events.traces.find(t=>t.status==='SUCCEEDED')??null},
      $transaction:async(fn,opts)=>{
        assert.equal(opts.isolationLevel,'Serializable');
        events.transactionAttempts++;
        const before={traces:events.traces.length,workouts:events.workouts.length,audits:events.audits.length};
        try {const result=await fn({auditLog:{create:async({data})=>{
          if(options.failAudit)throw new Error('audit unavailable');
          events.audits.push(data);
        }}});
          if(events.transactionAttempts<=(options.serializationFailures??0))throw new Prisma.PrismaClientKnownRequestError('write conflict',{code:'P2034',clientVersion:'test'});
          return result;
        }
        catch(e){events.traces.length=before.traces;events.workouts.length=before.workouts;events.audits.length=before.audits;throw e;}
      }
    },
    { assertAllowed: async () => undefined },
    { buildWorkoutGenerationContext: async () => ({
      studentId: request.studentId,
      exercises: options.emptyCatalog ? [] : [{ exerciseId, name: 'Agachamento' }],
      equipment: [],
    }) },
    { sanitize: (value) => value },
    { execute: async (input) => {
      events.providerCalls++;
      events.providerInput = input.input;
      return { status: 'SUCCEEDED', output, flags: [], confidence: 0.95 };
    }, fenceWorkoutCandidate: async (_tenantId, _requestId, _period, tx) => {
      assert.ok(tx.auditLog);
      if(options.expiredQuota)throw new Error('quota expired');
    }, releaseRejectedWorkout: async (tenantId, requestId) => {
      events.quotaRefunds.push({ tenantId, requestId });
    } },
    { resolve: async () => ({
      available: !options.unavailable,
      profileId: 'profile-1',
      configuration: {
        providerCode: 'NULL_TEST',
        modelCode: 'mock-1',
        scope: 'GLOBAL',
        version: 1,
      },
      flags: [],
    }) },
    { recordExecution: async (data) => {
      events.traces.push(data);
      return { id: 'trace-1' };
    } },
    { validateAdvisoryOutput: async (_gymId, _userId, response) => ({
      valid: true,
      output: response,
      flags: [],
    }) },
    { createAiCandidate: async (dto) => {
      if(options.failWorkout)throw new Error('workout unavailable');
      events.workouts.push(dto);
      return { id: 'workout-1', status: 'PENDING_REVIEW', createdByAI: true };
    } },
  );
  return { service, events };
}

test('C03: provider response with no sessions is REJECTED before any successful trace or domain mutation', async () => {
  const { service, events } = harness({ sessions: [] });
  await assert.rejects(
    service.generate(identity, 'gym-1', request),
    (error) => error?.getStatus?.() === 502
      && error?.getResponse?.().code === 'AI_WORKOUT_GENERATION_INVALID_RESPONSE',
  );
  assert.equal(events.providerCalls, 1);
  assert.deepEqual(events.traces.map((trace) => trace.status), ['REJECTED']);
  assert.equal(events.traces[0].failureCategory, 'INVALID_RESPONSE');
  assert.equal(events.traces[0].requestId, request.requestId);
  assert.equal(typeof events.traces[0].outputHash, 'string');
  assert.equal(events.traces[0].output, undefined);
  assert.equal(events.workouts.length, 0);
  assert.equal(events.audits.length, 0);
  assert.deepEqual(events.quotaRefunds, [{ tenantId: 'gym-1', requestId: request.requestId }]);
});

test('C03: forged or noncanonical exercise identifiers cannot produce a successful execution trace', async () => {
  const { service, events } = harness({
    sessions: [{ name: 'Treino', exercises: [{ exerciseId: 'not-an-uuid' }] }],
  });
  await assert.rejects(service.generate(identity, 'gym-1', request), /AI_WORKOUT_GENERATION_INVALID_RESPONSE|Bad Gateway/i);
  assert.deepEqual(events.traces.map((trace) => trace.status), ['REJECTED']);
  assert.equal(events.workouts.length, 0);
  assert.equal(events.quotaRefunds.length, 1);
});

test('C03: valid candidate is normalized before SUCCESS and remains pending human review', async () => {
  const { service, events } = harness({
    sessions: [{ name: 'Treino A', exercises: [{ exerciseId, sets: 3, reps: '12' }] }],
  });
  const result = await service.generate(identity, 'gym-1', request);
  assert.deepEqual(events.traces.map((trace) => trace.status), ['SUCCEEDED']);
  assert.equal(events.workouts.length, 1);
  assert.equal(events.workouts[0].studentId, request.studentId);
  assert.equal(events.workouts[0].sessions[0].exercises[0].exerciseId, exerciseId);
  assert.equal(result.workout.status, 'PENDING_REVIEW');
  assert.equal(result.requiresHumanReview, true);
  assert.equal(events.quotaRefunds.length, 0);
  assert.equal(events.audits[0].next.aiExecutionTraceId, 'trace-1');
});

test('unavailable governed profile never reserves provider execution', async()=>{
  const {service,events}=harness({}, {unavailable:true});
  await assert.rejects(service.generate(identity,'gym-1',request),e=>e.getStatus()===503);
  assert.equal(events.providerCalls,0);
});
test('failed candidate or link audit rolls back successful trace and refunds exact request quota',async()=>{
  for(const options of [{failWorkout:true},{failAudit:true}]){
    const {service,events}=harness({sessions:[{name:'Treino',exercises:[{exerciseId,sets:3,reps:'12'}]}]},options);
    await assert.rejects(service.generate(identity,'gym-1',request),/unavailable/);
    assert.deepEqual(events.traces,[]);
    assert.deepEqual(events.workouts,[]);
    assert.deepEqual(events.audits,[]);
    assert.deepEqual(events.quotaRefunds,[{tenantId:'gym-1',requestId:request.requestId}]);
  }
});

test('C03: known serializable rollback retries only the atomic write, not AI execution',async()=>{
  const {service,events}=harness({sessions:[{name:'Treino',exercises:[{exerciseId}]}]},{serializationFailures:1});
  const result=await service.generate(identity,'gym-1',request);
  assert.equal(result.requiresHumanReview,true);
  assert.equal(events.transactionAttempts,2);
  assert.equal(events.providerCalls,1);
  assert.equal(events.traces.length,1);
  assert.equal(events.workouts.length,1);
  assert.equal(events.audits.length,1);
  assert.equal(events.quotaRefunds.length,0);
});
test('C03: exhausted P2034 retries leave no candidate and release the exact request once',async()=>{
  const {service,events}=harness({sessions:[{name:'Treino',exercises:[{exerciseId}]}]},{serializationFailures:3});
  await assert.rejects(service.generate(identity,'gym-1',request),e=>e.code==='P2034');
  assert.equal(events.transactionAttempts,3);
  assert.equal(events.providerCalls,1);
  assert.deepEqual(events.traces,[]);
  assert.deepEqual(events.workouts,[]);
  assert.deepEqual(events.audits,[]);
  assert.deepEqual(events.quotaRefunds,[{tenantId:'gym-1',requestId:request.requestId}]);
});

test('IA-02: canonical-looking UUID not offered to provider is rejected and refunded', async()=>{
  const foreign='2cd3fd14-b832-4c53-90a9-e46ea9e46af2';
  for(const item of [{exerciseId:foreign},{exerciseId,equipmentId:foreign}]){
    const {service,events}=harness({sessions:[{name:'A',exercises:[item]}]});
    await assert.rejects(service.generate(identity,'gym-1',request),e=>e.getStatus()===502);
    assert.equal(events.workouts.length,0);
    assert.equal(events.traces[0].status,'REJECTED');
    assert.equal(events.quotaRefunds.length,1);
    assert.equal(events.providerInput.context.exercises[0].exerciseId,exerciseId);
  }
});
test('IA-02: empty canonical catalog never invokes or reserves a provider',async()=>{
  const {service,events}=harness({}, {emptyCatalog:true});
  await assert.rejects(service.generate(identity,'gym-1',request),e=>e.getStatus()===503&&e.getResponse().code==='AI_WORKOUT_CATALOG_UNAVAILABLE');
  assert.equal(events.providerCalls,0);
});

test('IA-01: an expired or recovered quota cannot commit a successful candidate',async()=>{
  const {service,events}=harness({sessions:[{name:'Treino',exercises:[{exerciseId}]}]},{expiredQuota:true});
  await assert.rejects(service.generate(identity,'gym-1',request),/quota expired/);
  assert.deepEqual(events.workouts,[]);
  assert.deepEqual(events.traces,[]);
  assert.deepEqual(events.audits,[]);
});

test('C03 accepts case-equivalent canonical UUID without extending the allowed catalog',async()=>{
  const {service,events}=harness({sessions:[{name:'Treino',exercises:[{exerciseId:exerciseId.toUpperCase()}]}]});
  const result=await service.generate(identity,'gym-1',request);
  assert.equal(result.requiresHumanReview,true);
  assert.equal(events.workouts[0].sessions[0].exercises[0].exerciseId,exerciseId);
  assert.equal(events.quotaRefunds.length,0);
});
