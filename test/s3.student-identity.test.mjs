import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { StudentsService } = require('../dist/src/modules/students/students.service.js');

function studentRole() {
  return { id: 'role-student', name: 'STUDENT' };
}

function auditMock() {
  return {
    record: async () => ({ id: 'audit-test' }),
  };
}

function entitlementsMock(limit = 15) {
  return {
    resolveFeature: async () => ({
      featureKey: 'commercial.trial_students_max',
      kind: 'LIMIT',
      value: limit,
      source: 'PLAN_ENTITLEMENT',
      subscriptionId: 'subscription-trial',
    }),
  };
}

test('student service no longer contains the fixed aluno123 credential', async () => {
  const source = await readFile('src/modules/students/students.service.ts', 'utf8');
  assert.equal(source.includes("bcrypt.hash('aluno123'"), false);
  assert.equal(source.includes('STUDENT_ONBOARDING'), true);
});

test('existing active user is reused instead of creating a duplicate User', async () => {
  let userCreateCalls = 0;
  let roleCreateCalls = 0;
  const existingUser = {
    id: 'user-existing',
    email: 'aluno@example.com',
    name: 'Aluno Existente',
    phone: null,
    active: true,
  };

  const tx = {
    user: {
      findMany: async ({ where }) => { assert.deepEqual(where.email, { equals: 'aluno@example.com', mode: 'insensitive' }); return [existingUser]; },
      create: async () => {
        userCreateCalls += 1;
        throw new Error('duplicate user must not be created');
      },
    },
    userRole: {
      findMany: async () => [],
      create: async () => {
        roleCreateCalls += 1;
        return { id: 'ur-1' };
      },
    },
    student: {
      findFirst: async ({ where }) => { assert.deepEqual(where, { gymId: 'gym-a', userId: existingUser.id }); return null; },
      create: async ({ data }) => ({
        id: 'student-1',
        ...data,
        status: 'ACTIVE',
        enrollmentDate: new Date('2026-09-03T00:00:00Z'),
        user: existingUser,
      }),
    },
    session: {
      updateMany: async () => ({ count: 0 }),
      create: async () => {
        throw new Error('active existing user must not receive onboarding invite');
      },
    },
  };

  const prisma = {
    gym: { findFirst: async () => ({ id: 'gym-a', active: true }) },
    student: { findFirst: async () => null },
    user: { findMany: async () => [existingUser] },
    role: { findUnique: async () => studentRole() },
    // Canonical subscription read used to distinguish paid four-tier limits from historical trials.
    tenantProductSubscription: { findFirst: async () => null },
    commercialTrialProvisioning: { findFirst: async () => null },
    $transaction: async (callback) => callback({ ...prisma, ...tx }),
  };

  const service = new StudentsService(prisma, auditMock(), entitlementsMock());
  const result = await service.create(
    { name: 'Outro Nome', email: '  ALUNO@EXAMPLE.COM  ' },
    'gym-a',
  );

  assert.equal(userCreateCalls, 0);
  assert.equal(roleCreateCalls, 1);
  assert.equal(result.onboarding.required, false);
  assert.equal(result.email, existingUser.email);
});

test('new student receives a random one-time onboarding token and starts inactive', async () => {
  let createdUserData;
  let createdSessionData;

  const tx = {
    user: {
      findMany: async () => [],
      create: async ({ data }) => {
        createdUserData = data;
        return {
          id: 'user-new',
          email: data.email,
          name: data.name,
          phone: data.phone ?? null,
          active: data.active,
        };
      },
    },
    userRole: {
      findMany: async () => [],
      create: async () => ({ id: 'ur-new' }),
    },
    student: {
      create: async ({ data }) => ({
        id: 'student-new',
        ...data,
        status: 'ACTIVE',
        enrollmentDate: new Date('2026-09-03T00:00:00Z'),
        user: {
          id: data.userId,
          email: 'novo@example.com',
          name: 'Novo Aluno',
          phone: null,
        },
      }),
    },
    session: {
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }) => {
        createdSessionData = data;
        return { id: 'invite-session', ...data };
      },
    },
  };

  const prisma = {
    gym: { findFirst: async () => ({ id: 'gym-a', active: true }) },
    student: { findFirst: async () => null },
    user: { findMany: async () => [] },
    role: { findUnique: async () => studentRole() },
    // Canonical subscription read used to distinguish paid four-tier limits from historical trials.
    tenantProductSubscription: { findFirst: async () => null },
    commercialTrialProvisioning: { findFirst: async () => null },
    $transaction: async (callback) => callback({ ...prisma, ...tx }),
  };

  const service = new StudentsService(prisma, auditMock(), entitlementsMock());
  const result = await service.create(
    { name: 'Novo Aluno', email: '  NOVO@EXAMPLE.COM  ' },
    'gym-a',
  );

  assert.equal(createdUserData.active, false);
  assert.equal(createdUserData.email, 'novo@example.com');
  assert.equal(typeof createdUserData.passwordHash, 'string');
  assert.equal(result.onboarding.required, true);
  assert.ok(result.onboarding.token.length >= 32);
  assert.equal(createdSessionData.deviceName, 'STUDENT_ONBOARDING');
  assert.notEqual(createdSessionData.refreshTokenHash, result.onboarding.token);
  assert.match(createdSessionData.refreshTokenHash, /^[a-f0-9]{64}$/);
});

test('cross-tenant gymId in student payload is rejected', async () => {
  const service = new StudentsService({}, auditMock(), entitlementsMock());

  await assert.rejects(
    () => service.create({ gymId: 'gym-b', name: 'A', email: 'a@b.com' }, 'gym-a'),
    /Academia não encontrada/,
  );
});

test('invalid or already-used onboarding token is rejected', async () => {
  const prisma = {
    session: { findFirst: async () => null },
  };
  const service = new StudentsService(prisma, auditMock(), entitlementsMock());

  await assert.rejects(
    () => service.acceptInvite({ token: 'x'.repeat(43), password: 'SenhaNova123!' }),
    /Convite inválido ou expirado/,
  );
});


test('trial student cap blocks the 16th non-canceled student', async () => {
  let transactionCalls = 0;
  const prisma = {
    gym: { findFirst: async () => ({ id: 'gym-a', active: true }) },
    student: { findFirst: async () => null },
    user: { findMany: async () => [] },
    role: { findUnique: async () => studentRole() },
    commercialTrialProvisioning: {
      findFirst: async () => ({
        subscriptionId: 'subscription-trial', trialEndsAt: new Date('2099-01-01T00:00:00Z'),
      }),
    },
    tenantProductSubscription: {
      findFirst: async () => ({ id: 'subscription-trial', effectiveUntil: new Date('2099-01-01T00:00:00Z') }),
    },
    $transaction: async (callback, options) => {
      transactionCalls += 1;
      assert.equal(options.isolationLevel, 'Serializable');
      return callback({
        ...prisma,
        student: {
          count: async () => 15,
        },
      });
    },
  };

  const service = new StudentsService(prisma, auditMock(), entitlementsMock(15));
  await assert.rejects(
    () =>
      service.create(
        { name: 'Aluno 16', email: 'aluno16@example.com' },
        'gym-a',
        'owner-a',
      ),
    /Trial limitado a 15 alunos/,
  );
  assert.equal(transactionCalls, 1);
});

test('paid/non-trial tenant does not receive the trial-only student cap', async () => {
  const existingUser = {
    id: 'user-paid',
    email: 'paid@example.com',
    name: 'Paid Student',
    phone: null,
    active: true,
  };
  const tx = {
    userRole: {
      findMany: async () => [{ id: 'existing-role', active: true }],
      create: async () => {
        throw new Error('MUST_NOT_CREATE_ROLE');
      },
    },
    student: {
      findFirst: async () => null,
      create: async ({ data }) => ({
        id: 'student-paid',
        ...data,
        status: 'ACTIVE',
        enrollmentDate: new Date('2026-09-28T00:00:00Z'),
        user: existingUser,
      }),
    },
    session: {
      updateMany: async () => ({ count: 0 }),
      create: async () => {
        throw new Error('MUST_NOT_CREATE_SESSION');
      },
    },
  };
  const prisma = {
    gym: { findFirst: async () => ({ id: 'gym-a', active: true }) },
    student: { findFirst: async () => null },
    user: { findMany: async () => [existingUser] },
    role: { findUnique: async () => studentRole() },
    // Canonical subscription read used to distinguish paid four-tier limits from historical trials.
    tenantProductSubscription: { findFirst: async () => null },
    commercialTrialProvisioning: { findFirst: async () => null },
    $transaction: async (callback, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return callback({ ...prisma, ...tx });
    },
  };

  const service = new StudentsService(prisma, auditMock(), entitlementsMock(15));
  const result = await service.create(
    { name: existingUser.name, email: existingUser.email },
    'gym-a',
    'owner-a',
  );
  assert.equal(result.id, 'student-paid');
});


test('student invite is atomically claimed before activation; replay cannot overwrite password', async () => {
  let claimCount = 0;
  let passwordUpdates = 0;
  const invite = { id: 'inv-a', userId: 'student-a', refreshTokenHash: 'opaque' };
  const prisma = {
    session: { findFirst: async () => invite },
    $transaction: async (fn) => fn({
      session: { updateMany: async ({ where }) => {
        assert.equal(where.id, invite.id);
        assert.equal(where.userId, invite.userId);
        assert.equal(where.revokedAt, null);
        claimCount += 1;
        return { count: claimCount === 1 ? 1 : 0 };
      } },
      user: { update: async () => { passwordUpdates += 1; } },
    }),
  };
  const service = new StudentsService(prisma, auditMock(), entitlementsMock());
  const body = { token: 'a'.repeat(43), password: 'SenhaNova123!' };
  assert.deepEqual(await service.acceptInvite(body), { activated: true, userId: 'student-a' });
  await assert.rejects(() => service.acceptInvite(body), /Convite inválido ou expirado/);
  assert.equal(claimCount, 2);
  assert.equal(passwordUpdates, 1);
});

const { Prisma } = require('@prisma/client');
const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const { CreateStudentDto } = require('../dist/src/modules/students/dto/create-student.dto.js');

test('A03-04 DTO normalizes email before validation without accepting non-string input', () => {
  const dto = plainToInstance(CreateStudentDto, { name: 'Aluno', email: '  Aluno@Example.COM ' });
  assert.equal(dto.email, 'aluno@example.com');
  assert.deepEqual(validateSync(dto), []);
  assert.ok(validateSync(plainToInstance(CreateStudentDto, {name:'Aluno',email:42})).length);
});

function identityFixture({ candidates = [], enrolled = false, roles = [], gymActive = true } = {}) {
  const writes = [], reads = [];
  const tx = {
    gym: {findFirst: async ({where})=>{reads.push('gym');assert.deepEqual(where,{id:'gym-a',active:true});return gymActive?{id:'gym-a'}:null;}},
    tenantProductSubscription: {findFirst:async()=>null},
    commercialTrialProvisioning: {findFirst:async()=>null},
    user: {findMany:async q=>{reads.push('identity');assert.deepEqual(q,{where:{email:{equals:'aluno@example.com',mode:'insensitive'}},take:2});return candidates;},
      create:async()=>{writes.push('user');assert.fail('must not create identity');}},
    student: {findFirst:async({where})=>{reads.push('enrollment');assert.deepEqual(where,{gymId:'gym-a',userId:'existing'});return enrolled?{id:'already-enrolled'}:null;},
      create:async()=>{writes.push('student');assert.fail('must not enroll');}},
    role: {findUnique:async()=>studentRole()},
    userRole: {findMany:async({where,take})=>{reads.push('membership');assert.deepEqual(where,{userId:'existing',roleId:'role-student',gymId:'gym-a'});assert.equal(take,2);return roles;},
      create:async()=>{writes.push('membership');assert.fail('must not create membership');}},
    session: {create:async()=>{writes.push('invite');assert.fail('must not issue invite');}},
  };
  const db={$transaction:async(op,options)=>{assert.equal(options.isolationLevel,'Serializable');return op(tx);}};
  return {service:new StudentsService(db,{record:async()=>assert.fail('must not write audit')},{}),tx,db,writes,reads};
}

test('A03-04 ambiguous canonical identity, existing enrollment and disabled account fail closed inside the transaction',async()=>{
  const active={id:'existing',email:'Aluno@Example.com',active:true};
  for(const setup of [
    {candidates:[active,{...active,id:'collision'}]},
    {candidates:[{...active,email:'different@example.com'}]},
    {candidates:[active],enrolled:true},
    {candidates:[{...active,active:false}]},
    {candidates:[active],roles:[{id:'revoked',active:false}]},
    {candidates:[active],roles:[{id:'one',active:true},{id:'two',active:true}]},
  ]){
    const h=identityFixture(setup);
    await assert.rejects(()=>h.service.create({name:'Aluno',email:'ALUNO@EXAMPLE.COM'},'gym-a'),e=>e.getStatus()===409);
    assert.deepEqual(h.writes,[]);
  }
  const h=identityFixture({gymActive:false});
  await assert.rejects(()=>h.service.create({name:'Aluno',email:'aluno@example.com'},'gym-a'),e=>e.getStatus()===404);
  assert.deepEqual(h.reads,['gym']);
});

test('A03-04 a serialization retry rereads identity and enrollment rather than reusing stale information',async()=>{
  const h=identityFixture({candidates:[{id:'existing',email:'Aluno@Example.com',active:true}]});
  let attempts=0;
  h.db.$transaction=async(op,options)=>{
    attempts++;
    assert.equal(options.isolationLevel,'Serializable');
    if(attempts===1){
      h.tx.student.findFirst=async()=>{throw new Prisma.PrismaClientKnownRequestError('serialization',{code:'P2034',clientVersion:'6.19.3'});};
    }else{
      h.tx.student.findFirst=async()=>({id:'concurrent-enrollment'});
    }
    return op(h.tx);
  };
  await assert.rejects(()=>h.service.create({name:'Aluno',email:'ALUNO@EXAMPLE.COM'},'gym-a'),e=>e.getStatus()===409&&/já cadastrado/.test(e.message));
  assert.equal(attempts,2);
  assert.equal(h.reads.filter(x=>x==='identity').length,2);
  assert.deepEqual(h.writes,[]);
});

test('A03-04 exhausted serialization retries return conflict and never claim successful enrollment',async()=>{
  let attempts=0;
  const svc=new StudentsService({$transaction:async()=>{attempts++;throw new Prisma.PrismaClientKnownRequestError('serialization',{code:'P2034',clientVersion:'6.19.3'});}}, {}, {});
  await assert.rejects(()=>svc.create({name:'Aluno',email:'aluno@example.com'},'gym-a'),e=>e.getStatus()===409);
  assert.equal(attempts,3);
});


test('student reads without active gym reject before querying storage', async () => {
  const service = new StudentsService({ student: { findMany: async () => assert.fail('unexpected list'), findFirst: async () => assert.fail('unexpected detail') } }, {}, {});
  for (const gymId of [undefined, null, '']) {
    await assert.rejects(() => service.findAll(gymId), error => error.getStatus() === 400);
    await assert.rejects(() => service.findOne('student-a', gymId), error => error.getStatus() === 404);
  }
});
