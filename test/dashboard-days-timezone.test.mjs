import test from 'node:test';
import assert from 'node:assert/strict';

const { DashboardService } = await import('../dist/src/modules/dashboard/dashboard.service.js');

test('check-in às 22h15 em São Paulo conta no dia local, não no dia UTC seguinte', async () => {
  const checkedInAt = new Date('2026-11-28T01:15:00.000Z');
  const prisma = {
    gym: { findUnique: async () => ({ timezone: 'America/Sao_Paulo' }) },
    studentSchedule: { findMany: async () => [{ checkedInAt }] },
  };
  const service = new DashboardService(prisma);
  const realNow = Date.now;
  Date.now = () => new Date('2026-11-28T01:20:00.000Z').getTime();
  const OriginalDate = globalThis.Date;
  class FixedDate extends OriginalDate { constructor(...a) { super(...(a.length ? a : [OriginalDate.now()])); } static now() { return Date.now(); } }
  globalThis.Date = FixedDate;
  try {
    const rows = await service.getAttendance('gym-1', 7);
    assert.equal(rows.length, 7);
    assert.equal(rows.at(-1).date, '2026-11-27');
    assert.equal(rows.at(-1).count, 1);
    assert.ok(!rows.some((r) => r.date === '2026-11-28'));
  } finally { globalThis.Date = OriginalDate; Date.now = realNow; }
});

test('dayWindow devolve dias civis consecutivos terminando hoje no fuso', () => {
  const keys = DashboardService.dayWindow(new Date('2026-11-28T01:20:00.000Z'), 3, 'America/Sao_Paulo');
  assert.deepEqual(keys, ['2026-11-25', '2026-11-26', '2026-11-27']);
});

const { DashboardController } = await import('../dist/src/modules/dashboard/dashboard.controller.js');

test('attendance fails closed without an active tenant and filters both student and slot', async () => {
  const queries = [];
  const service = new DashboardService({
    gym: { findUnique: async () => ({ timezone: 'America/Sao_Paulo' }) },
    studentSchedule: { findMany: async (query) => { queries.push(query); return []; } },
  });
  await assert.rejects(service.getAttendance(undefined, 7), e => e.getStatus() === 403);
  await assert.rejects(service.getAttendance('', 7), e => e.getStatus() === 403);
  assert.equal(queries.length, 0);
  await service.getAttendance('gym-a', 7);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].where.student, { gymId: 'gym-a' });
  assert.deepEqual(queries[0].where.slot, { gymId: 'gym-a' });
  assert.equal(queries[0].where.status, 'CHECKED_IN');
});

test('dashboard windows reject invalid or oversized days before any database query', async () => {
  let reads = 0;
  const read = async () => { reads++; return []; };
  const service = new DashboardService({
    studentSchedule: { findMany: read },
    financialTransaction: { findMany: read },
    student: { findMany: read },
  });
  for (const days of [0, -1, 1.5, NaN, Infinity, 367, 1000000]) {
    for (const method of ['getAttendance', 'getRevenueByDay', 'getUpcomingBirthdays']) {
      await assert.rejects(service[method]('gym-a', days), e => e.getStatus() === 400);
    }
  }
  assert.equal(reads, 0);
});

test('dashboard controller uses canonical active gym and validates the whole days input', async () => {
  const calls = [];
  const controller = new DashboardController({
    getAttendance: (...args) => calls.push(['attendance', ...args]),
    getRevenueByDay: (...args) => calls.push(['revenue', ...args]),
    getUpcomingBirthdays: (...args) => calls.push(['birthdays', ...args]),
    getOverdueCharges: (...args) => calls.push(['overdue', ...args]),
  }, {});
  const user = { gymId: 'legacy-gym', activeGymId: 'gym-a' };
  for (const invalid of ['', '0', '-1', '7.5', '7days', '1e3', '367', '1000000']) {
    for (const method of ['getAttendance', 'getRevenue', 'getBirthdays']) {
      assert.throws(() => controller[method](user, invalid), e => e.getStatus() === 400);
    }
  }
  assert.equal(calls.length, 0);
  controller.getAttendance(user);
  controller.getRevenue(user, '366');
  controller.getBirthdays(user, '1');
  controller.getOverdue(user);
  controller.getAttendance({ gymId: 'gym-b' }, '30');
  assert.deepEqual(calls, [
    ['attendance', 'gym-a', 7],
    ['revenue', 'gym-a', 366],
    ['birthdays', 'gym-a', 1],
    ['overdue', 'gym-a'],
    ['attendance', 'gym-b', 30],
  ]);
});
