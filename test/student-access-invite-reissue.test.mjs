import test from 'node:test';
import assert from 'node:assert/strict';

const { StudentsService } = await import('../dist/src/modules/students/students.service.js');

function service(student) {
  const calls = { revoked: 0, created: [], audits: [] };
  const tx = {
    session: {
      updateMany: async () => { calls.revoked += 1; return { count: 1 }; },
      create: async ({ data }) => { calls.created.push(data); return data; },
    },
  };
  const prisma = {
    student: { findFirst: async ({ where }) => (student && where.gymId === 'gym-a' ? student : null) },
    $transaction: async (fn) => fn(tx),
  };
  const audit = { record: async (entry) => { calls.audits.push(entry); } };
  return { svc: new StudentsService(prisma, audit, {}), calls };
}

test('gera novo link de primeiro acesso para aluno ainda inativo, revogando o anterior', async () => {
  const { svc, calls } = service({ id: 'st-1', user: { id: 'u-1', active: false, email: 'a@x' } });
  const result = await svc.reissueAccessInvite('st-1', 'gym-a', 'owner-1');
  assert.equal(result.required, true);
  assert.ok(result.token.length >= 32);
  assert.equal(calls.revoked, 1);
  assert.equal(calls.created[0].deviceName, 'STUDENT_ONBOARDING');
  assert.notEqual(calls.created[0].refreshTokenHash, result.token);
  assert.equal(calls.audits[0].action, 'STUDENT_ACCESS_INVITE_REISSUED');
});

test('aluno já ativo não recebe convite (usa recuperação de senha)', async () => {
  const { svc } = service({ id: 'st-1', user: { id: 'u-1', active: true, email: 'a@x' } });
  await assert.rejects(() => svc.reissueAccessInvite('st-1', 'gym-a'), /já ativou/);
});

test('aluno de outra academia não é encontrado', async () => {
  const { svc } = service({ id: 'st-1', user: { id: 'u-1', active: false } });
  await assert.rejects(() => svc.reissueAccessInvite('st-1', 'gym-b'), /não encontrado/);
});
