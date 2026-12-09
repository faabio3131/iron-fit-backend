import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Prisma } = require('@prisma/client');
const { validateSync } = require('class-validator');
const { ExercisesService } = require('../dist/src/modules/exercises/exercises.service.js');
const { AssessmentsService } = require('../dist/src/modules/assessments/assessments.service.js');
const { CreateAssessmentDto } = require('../dist/src/modules/assessments/dto/create-assessment.dto.js');
const { WorkoutsService } = require('../dist/src/modules/workouts/workouts.service.js');
const { GymsService } = require('../dist/src/modules/gyms/gyms.service.js');
const admin = { id: 'admin-a', roles: ['SUPER_ADMIN'], scope: 'global', activeGymId: null, isSuperAdmin: true };

test('C02 concurrent exercise catalog insert collision returns conflict, not HTTP 500', async () => {
  let attempted = 0;
  const service = new ExercisesService({
    $transaction: async (operation, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return operation({ exercise: {
        findUnique: async () => null,
        create: async () => {
          attempted++;
          throw new Prisma.PrismaClientKnownRequestError('Unique violation', {
            code: 'P2002', clientVersion: '6.19.3',
          });
        },
      } });
    },
  });
  await assert.rejects(
    () => service.create({ name: 'Agachamento', muscleGroup: 'Pernas' }, admin),
    error => error?.getStatus?.() === 409,
  );
  assert.equal(attempted, 1);
});

test('C02 assessment DTO rejects zero/negative measurements and invalid body fat', () => {
  for (const invalid of [
    { weight: 0 }, { weight: -1 }, { height: 0 },
    { bmi: 0 }, { bodyFatPercent: -1 }, { bodyFatPercent: 101 },
  ]) {
    const dto = Object.assign(new CreateAssessmentDto(), invalid);
    const errors = validateSync(dto);
    assert.ok(errors.length > 0, 'Accepted invalid assessment: ' + JSON.stringify(invalid));
  }
  const valid = Object.assign(new CreateAssessmentDto(), {
    weight: 79.5, height: 180, bodyFatPercent: 0,
  });
  assert.deepEqual(validateSync(valid), []);
});

test('C02 invalid clinical assessment data is rejected at service boundary too', async () => {
  let created = 0;
  const service = new AssessmentsService({
    student: { findFirst: async () => ({ id: 'student-a', status: 'ACTIVE', user: { name: 'Ana' } }) },
    $transaction: async (op) => op({
      student: { findFirst: async () => ({ id: 'student-a', status: 'ACTIVE' }) },
      assessment: { create: async () => { created++; } },
    }),
  });
  await assert.rejects(
    () => service.create({ studentId: 'student-a', weight: 70, height: 0 }, 'trainer-a', 'gym-a'),
    error => error?.getStatus?.() === 400,
  );
  assert.equal(created, 0);
});

test('C02 BMI computation is finite and respects an explicit valid BMI', async () => {
  const inputs = [];
  const prisma = {
    student: { findFirst: async () => ({ id: 'student-a', status: 'ACTIVE', user: { name: 'Ana' } }) },
    assessment: {
      create: async ({ data }) => {
        inputs.push(data);
        return { ...data, id: 'assessment-a', createdAt: new Date() };
      },
    },
    workout: { count: async () => 0 },
    auditLog: { create: async ({ data }) => ({ id: 'audit-a', ...data }) },
    $transaction: async (op, options) => { assert.equal(options.isolationLevel, 'Serializable'); return op(prisma); },
  };
  const service = new AssessmentsService(prisma);
  await service.create({ studentId: 'student-a', weight: 81, height: 180 }, 'trainer-a', 'gym-a');
  assert.equal(inputs[0].bmi, 25);
  await service.create({ studentId: 'student-a', weight: 81, height: 180, bmi: 24.3 }, 'trainer-a', 'gym-a');
  assert.equal(inputs[1].bmi, 24.3);
});

test('C02 human workout approval cannot commit when canonical audit fails', async () => {
  let status = 'DRAFT';
  let attempts = 0;
  const prisma = {
    workout: {
      findUnique: async () => ({
        id: 'workout-a', status, approvedById: null,
        student: { gymId: 'gym-a' },
      }),
    },
    $transaction: async (operation, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      let uncommitted = null;
      const tx = {
        workout: {
          update: async ({ where, data }) => {
            assert.deepEqual(where, { id: 'workout-a', status: 'DRAFT' });
            uncommitted = data;
            attempts++;
            return { id: 'workout-a', status: data.status, approvedById: data.approvedById };
          },
        },
        auditLog: { create: async () => { throw new Error('audit unavailable'); } },
      };
      const result = await operation(tx);
      status = uncommitted.status;
      return result;
    },
  };
  const service = new WorkoutsService(prisma);
  await assert.rejects(
    () => service.updateStatus('workout-a', 'APPROVED', 'trainer-a', 'gym-a'),
    /audit unavailable/,
  );
  assert.equal(attempts, 1);
  assert.equal(status, 'DRAFT');
});

test('global exercise creation rejects tenant roles and missing context before any write', async () => {
  let transactions = 0;
  const service = new ExercisesService({ $transaction: async () => { transactions++; } });
  for (const actor of [undefined,
    ...['OWNER', 'MANAGER', 'TRAINER', 'RECEPTION', 'STUDENT'].map(role => ({ id: 'tenant-user', roles: [role], scope: 'tenant', activeGymId: 'gym-a', isSuperAdmin: false })),
    { ...admin, scope: 'tenant', activeGymId: 'gym-a' },
    { ...admin, isSuperAdmin: false },
  ]) {
    await assert.rejects(() => service.create({ name: 'Unauthorized' }, actor), e => e.getStatus() === 403);
  }
  await assert.rejects(() => service.create({ name: '   ' }, admin), e => e.getStatus() === 400);
  await assert.rejects(() => service.create({ name: 'Unsafe', videoUrl: 'http://example.test/a' }, admin), e => e.getStatus() === 400);
  assert.equal(transactions, 0);
});

test('global publication and audit commit atomically, including rollback on audit failure', async () => {
  for (const auditFails of [false, true]) {
    const committed = [], pending = [];
    const service = new ExercisesService({
      $transaction: async (operation, options) => {
        assert.equal(options.isolationLevel, 'Serializable');
        const result = await operation({
          exercise: {
            findUnique: async ({ where }) => { assert.equal(where.name, 'Remada'); return null; },
            create: async ({ data }) => { pending.push(data); return { id: 'exercise-a', ...data, videoUrl: null }; },
          },
          auditLog: { create: async ({ data }) => {
            assert.equal(data.gymId, null); assert.equal(data.userId, admin.id);
            assert.equal(data.action, 'EXERCISE_CATALOG_CREATED');
            assert.equal(data.entityId, 'exercise-a');
            if (auditFails) throw new Error('audit unavailable');
            pending.push(data); return data;
          } },
        });
        committed.push(...pending); return result;
      },
    });
    if (auditFails) {
      await assert.rejects(() => service.create({ name: ' Remada ' }, admin), /audit unavailable/);
      assert.deepEqual(committed, []);
    } else {
      assert.equal((await service.create({ name: ' Remada ' }, admin)).name, 'Remada');
      assert.equal(committed.length, 2);
    }
  }
});

function auditedCreationHarness({ status = 'ACTIVE', auditFails = false, collision = false, foreign = false } = {}) {
  const committed = [], attempted = [], reads = [];
  let transactions = 0;
  const prisma = {
    $transaction: async (op, options) => {
      transactions++;
      assert.equal(options.isolationLevel, 'Serializable');
      const pending = [];
      const insert = (kind, data) => {
        attempted.push(kind);
        const value = { id: kind+'-a', ...data, createdAt: new Date() };
        pending.push({ kind, value });
        return value;
      };
      const tx = {
        gym: {
          findUnique: async ({where}) => { assert.deepEqual(where,{slug:'gym-new'}); return null; },
          create: async ({data}) => {
            if (collision) throw new Prisma.PrismaClientKnownRequestError('duplicate slug',{code:'P2002',clientVersion:'6.19.3'});
            return insert('gym',{...data,active:true});
          },
        },
        student: { findFirst: async ({where}) => {
          reads.push(where); assert.deepEqual(where,{id:'student-a',gymId:'gym-a'});
          return foreign ? null : {id:'student-a',gymId:'gym-a',status,user:{name:'Ana',email:'ana@example.test'}};
        } },
        assessment: { create: async ({data}) => insert('assessment',data) },
        workout: {
          count: async () => 0,
          create: async ({data}) => insert('workout',{...data,sessions:[]}),
        },
        auditLog: { create: async ({data}) => {
          if (auditFails) throw new Error('audit unavailable');
          return insert('audit',data);
        } },
      };
      const value = await op(tx);
      committed.push(...pending);
      return value;
    },
  };
  return {prisma,committed,attempted,reads,transactions:()=>transactions};
}

const assessmentInput={studentId:'student-a',weight:80,height:180};
const workoutInput={studentId:'student-a',sessions:[]};
const gymInput={name:'Academia',slug:'gym-new'};

test('A03-08 academy, assessment and workout creation atomically commit entity and audit or neither',async()=>{
  for(const auditFails of [false,true]){
    for(const [entity,action,operation] of [
      ['gym','GYM_CREATED',p=>new GymsService(p).create(gymInput,'admin-a')],
      ['assessment','ASSESSMENT_CREATED',p=>new AssessmentsService(p).create(assessmentInput,'trainer-a','gym-a')],
      ['workout','WORKOUT_CREATED',p=>new WorkoutsService(p).create(workoutInput,'gym-a','trainer-a')],
      ['workout','AI_WORKOUT_CANDIDATE_CREATED',p=>new WorkoutsService(p).createAiCandidate(workoutInput,'gym-a','trainer-a','request-a')],
    ]){
      const h=auditedCreationHarness({auditFails});
      if(auditFails){
        await assert.rejects(()=>operation(h.prisma),/audit unavailable/);
        assert.deepEqual(h.committed,[]);
        assert.deepEqual(h.attempted,[entity]);
      }else{
        const result=await operation(h.prisma);
        assert.deepEqual(h.committed.map(x=>x.kind),[entity,'audit']);
        assert.equal(h.committed[1].value.action,action);
        assert.equal(h.committed[1].value.entityId,result.id);
        if(entity==='workout') assert.equal(result.status,action.startsWith('AI_')?'PENDING_REVIEW':'DRAFT');
      }
      assert.equal(h.transactions(),1);
    }
  }
});

test('A03-08 inactive, suspended, canceled or foreign student cannot receive new assessment or workout',async()=>{
  for(const status of ['INACTIVE','SUSPENDED','CANCELED']){
    const h=auditedCreationHarness({status});
    await assert.rejects(()=>new AssessmentsService(h.prisma).create(assessmentInput,'trainer-a','gym-a'),e=>e.getStatus()===400);
    await assert.rejects(()=>new WorkoutsService(h.prisma).create(workoutInput,'gym-a','trainer-a'),e=>e.getStatus()===400);
    await assert.rejects(()=>new WorkoutsService(h.prisma).createAiCandidate(workoutInput,'gym-a','trainer-a','request-a'),e=>e.getStatus()===400);
    assert.deepEqual(h.attempted,[]);
  }
  const h=auditedCreationHarness({foreign:true});
  await assert.rejects(()=>new AssessmentsService(h.prisma).create(assessmentInput,'trainer-a','gym-a'),e=>e.getStatus()===404);
  await assert.rejects(()=>new WorkoutsService(h.prisma).create(workoutInput,'gym-a','trainer-a'),e=>e.getStatus()===404);
  assert.deepEqual(h.attempted,[]);
});

test('A03-08 concurrent academy slug collision is 409 and never writes success audit',async()=>{
  const h=auditedCreationHarness({collision:true});
  await assert.rejects(()=>new GymsService(h.prisma).create(gymInput,'admin-a'),e=>e.getStatus()===409);
  assert.deepEqual(h.committed,[]);
  assert.deepEqual(h.attempted,[]);
});
