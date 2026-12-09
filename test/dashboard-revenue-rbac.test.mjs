import test from 'node:test';
import assert from 'node:assert/strict';

const { DashboardController } = await import('../dist/src/modules/dashboard/dashboard.controller.js');
const { DashboardService } = await import('../dist/src/modules/dashboard/dashboard.service.js');

test('dashboard summary exposes financial data only for owner with active step-up', async () => {
  const calls = [];
  const service = {
    getSummary: async (gymId, options) => {
      calls.push({ gymId, options });
      return { gymId, options };
    },
  };
  const stepUp = {
    status: async (_userId, sessionId) => ({
      active: sessionId === 'owner-stepup',
      expiresAt: null,
    }),
  };
  const controller = new DashboardController(service, stepUp);

  await controller.getSummary({ id: 'reception-1', sessionId: 'reception', gymId: 'gym-reception', roles: ['RECEPTION'] });
  await controller.getSummary({ id: 'owner-1', sessionId: 'owner-no-stepup', activeGymId: 'gym-owner', roles: ['OWNER'] });
  await controller.getSummary({ id: 'owner-1', sessionId: 'owner-stepup', activeGymId: 'gym-owner', roles: ['OWNER'] });

  assert.deepEqual(calls[0], { gymId: 'gym-reception', options: { includeFinancial: false } });
  assert.deepEqual(calls[1], { gymId: 'gym-owner', options: { includeFinancial: false } });
  assert.deepEqual(calls[2], { gymId: 'gym-owner', options: { includeFinancial: true } });
});

test('dashboard service does not query or return financial data when includeFinancial is false', async () => {
  let aggregateCalls = 0;
  let rawCalls = 0;
  let chargeCountCalls = 0;
  const prisma = {
    $queryRaw: async () => { rawCalls++; assert.fail('financial SQL must not run without authority'); },
    student: { count: async () => 0 },
    equipment: { count: async () => 0 },
    financialTransaction: {
      aggregate: async () => {
        aggregateCalls += 1;
        return { _sum: { amount: 12345 } };
      },
    },
    charge: { count: async () => { chargeCountCalls += 1; return 0; } },
    workout: { count: async () => 0 },
  };
  const service = new DashboardService(prisma);
  const summary = await service.getSummary('gym-1', { includeFinancial: false });

  assert.equal(aggregateCalls, 0);
  assert.equal(rawCalls, 0);
  assert.equal(chargeCountCalls, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(summary, 'revenue'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(summary, 'charges'), false);
  assert.equal(summary.students.total, 0);
});

test('A03-05 monthly revenue uses parameterized tenant and reference instant, exact local calendar predicates and integer cents', async () => {
  const queries = [];
  const gymId = "gym-a";
  const now = new Date('2026-12-01T02:59:59.999Z');
  const service = new DashboardService({
    $queryRaw: async (strings, ...values) => {
      queries.push({ sql: strings.join('?'), values });
      return [{ amount: 123456n }];
    },
  });
  assert.equal(await service.monthlyRevenue(gymId, now), 123456);
  assert.deepEqual(queries[0].values, [gymId, now.toISOString()]);
  assert.match(queries[0].sql, /t\."gymId" = m\."id"/);
  assert.match(queries[0].sql, /t\."type" = 'INCOME'/);
  assert.match(queries[0].sql, /t\."status" = 'PAID'/);
  assert.match(queries[0].sql, /timezone\(m\."timezone", t\."paidAt" AT TIME ZONE 'UTC'\) >= m\.month_start/);
  assert.match(queries[0].sql, /timezone\(m\."timezone", t\."paidAt" AT TIME ZONE 'UTC'\) < m\.month_start \+ interval '1 month'/);
  assert.match(queries[0].sql, /pg_timezone_names/);
});

test('A03-05 absent or invalid timezone and unsafe integer aggregate fail closed; valid empty month is zero', async () => {
  for (const rows of [[], [{amount: 9007199254740992n}], [{amount: null}]]) {
    const service = new DashboardService({$queryRaw: async()=>rows});
    await assert.rejects(()=>service.monthlyRevenue('gym-a',new Date()), e=>e.getStatus()===503);
  }
  const service = new DashboardService({$queryRaw:async()=>[{amount:0n}]});
  assert.equal(await service.monthlyRevenue('gym-a',new Date()),0);
});

test('A03-05 summary without active tenant fails before financial SQL or operational counts', async () => {
  const service = new DashboardService({$queryRaw:async()=>assert.fail('unexpected financial read'),
    student:{count:async()=>assert.fail('unexpected operational read')}});
  await assert.rejects(()=>service.getSummary(undefined),e=>e.getStatus()===403);
});
