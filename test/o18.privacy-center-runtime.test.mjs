import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PrivacyGovernanceService } = require('../dist/src/modules/privacy/privacy-governance.service.js');

function makeHarness(student = {
  id: 'student-self',
  gymId: 'gym-a',
  consentHealth: false,
  consentComm: true,
  consentBiometry: false,
}) {
  const calls = {
    find: [],
    update: [],
    audits: [],
  };

  const prisma = {
    student: {
      findMany: async (args) => {
        calls.find.push(args);
        return student ? (Array.isArray(student) ? student : [student]) : [];
      },
      update: async (args) => {
        calls.update.push(args);
        return {
          id: student.id,
          consentHealth: args.data.consentHealth ?? student.consentHealth,
          consentComm: args.data.consentComm ?? student.consentComm,
          consentBiometry: args.data.consentBiometry ?? student.consentBiometry,
        };
      },
    },
    $transaction: async (operation,opts) => { assert.equal(opts.isolationLevel,'Serializable'); return operation(prisma); },
  };

  const audit = {
    record: async (args) => {
      calls.audits.push(args);
      return { id: 'audit-a' };
    },
  };

  return { service: new PrivacyGovernanceService(prisma, audit), calls };
}

test('O18 reads consents by authenticated user and active gym', async () => {
  const { service, calls } = makeHarness();

  const result = await service.getMyConsents('user-self','gym-a');

  assert.deepEqual(calls.find[0].where, { userId: 'user-self',gymId:'gym-a' });
  assert.equal(result.available, true);
  assert.equal(result.studentId, 'student-self');
  assert.equal(result.consentComm, true);
});

test('O18 returns non-applicable state for authenticated users without Student profile', async () => {
  const { service } = makeHarness(null);

  const result = await service.getMyConsents('owner-user','gym-a');

  assert.deepEqual(result, {
    available: false,
    studentId: null,
    consentHealth: null,
    consentComm: null,
    consentBiometry: null,
  });
});

test('O18 updates only the authenticated users own Student row and audits before/after', async () => {
  const { service, calls } = makeHarness();

  const result = await service.updateMyConsents('user-self','gym-a', {
    consentHealth: true,
  });

  assert.deepEqual(calls.find[0].where, { userId: 'user-self',gymId:'gym-a' });
  assert.equal(calls.update.length, 1);
  assert.deepEqual(calls.update[0].where, {id:'student-self',userId:'user-self',gymId:'gym-a'});
  assert.deepEqual(calls.update[0].data, { consentHealth: true });
  assert.equal(calls.audits.length, 1);
  assert.equal(calls.audits[0].gymId, 'gym-a');
  assert.equal(calls.audits[0].userId, 'user-self');
  assert.equal(calls.audits[0].action, 'PRIVACY_SELF_CONSENTS_UPDATED');
  assert.equal(result.consentHealth, true);
});

test('O18 rejects an empty consent update before any database write', async () => {
  const { service, calls } = makeHarness();

  await assert.rejects(
    () => service.updateMyConsents('user-self','gym-a', {}),
    /Informe ao menos um consentimento/,
  );

  assert.equal(calls.find.length, 0);
  assert.equal(calls.update.length, 0);
  assert.equal(calls.audits.length, 0);
});

test('O18 never selects a random profile without tenant scope or with duplicates',async()=>{
  const single=makeHarness();
  assert.equal((await single.service.getMyConsents('u',null)).available,false);
  await assert.rejects(single.service.updateMyConsents('u',null,{consentComm:false}),/Perfil de aluno não encontrado/);
  assert.equal(single.calls.find.length,0);
  const duplicate=makeHarness([{id:'a',gymId:'gym-a'},{id:'b',gymId:'gym-a'}]);
  await assert.rejects(duplicate.service.getMyConsents('u','gym-a'),/ambíguo/);
  await assert.rejects(duplicate.service.updateMyConsents('u','gym-a',{consentComm:false}),/ambíguo/);
  assert.equal(duplicate.calls.update.length,0);
});
