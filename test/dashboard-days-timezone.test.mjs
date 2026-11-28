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
