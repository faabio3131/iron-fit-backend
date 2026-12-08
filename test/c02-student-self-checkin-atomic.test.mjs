import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { PortalService } = require('../dist/src/modules/portal/portal.service.js');
const { gymBookingCivilDay } = require('../dist/src/common/time/booking-civil-day.js');

function fixture({ studentStatus = 'ACTIVE', failCode = null, denyBooking = false, auditFails = false, timezone = 'America/Sao_Paulo', bookingDate = null } = {}) {
  const calls = { lookups: [], updates: [], audits: 0, auditEntries: [], gymReads: [] };
  let status = 'SCHEDULED';
  let checkedInAt = null;
  const student = {
    id: 'student-a', gymId: 'gym-a', userId: 'user-a', status: studentStatus,
  };
  const tx = {
    gym: { findUnique: async (query) => {
      calls.gymReads.push(query);
      assert.deepEqual(query, { where: { id: 'gym-a' }, select: { timezone: true } });
      return { timezone };
    } },
    studentSchedule: {
      findFirst: async ({ where }) => {
        calls.lookups.push(where);
        assert.equal(where.studentId, student.id);
        assert.deepEqual(where.student, { gymId: 'gym-a', userId: 'user-a', status: 'ACTIVE' });
        assert.deepEqual(where.slot, { gymId: 'gym-a' });
        if (denyBooking || (bookingDate && (bookingDate < where.date.gte || bookingDate >= where.date.lt))) return null;
        return { id: 'booking-a', slot: { gymId: 'gym-a' } };
      },
      update: async ({ where, data }) => {
        calls.updates.push(where);
        assert.deepEqual(where, {
          id: 'booking-a', studentId: 'student-a', status: 'SCHEDULED',
          student: { gymId: 'gym-a', userId: 'user-a', status: 'ACTIVE' },
          slot: { gymId: 'gym-a' }, date: calls.lookups.at(-1).date,
        });
        if (failCode || status !== 'SCHEDULED') {
          throw Object.assign(new Error('lost race'), { code: failCode ?? 'P2025' });
        }
        status = data.status;
        checkedInAt = data.checkedInAt;
        return { id: 'booking-a', status, checkedInAt, slot: { gymId: 'gym-a' } };
      },
    },
  };
  const prisma = {
    student: { findFirst: async ({ where }) => {
      assert.deepEqual(where, { userId: 'user-a', gymId: 'gym-a' });
      return student;
    } },
    $transaction: async (fn, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      const before = { status, checkedInAt };
      try { return await fn(tx); } catch (error) {
        status = before.status;
        checkedInAt = before.checkedInAt;
        throw error;
      }
    },
  };
  const audit = { record: async (entry, transaction) => {
    assert.equal(transaction, tx);
    assert.equal(entry.gymId, 'gym-a');
    assert.equal(entry.userId, 'user-a');
    assert.equal(entry.action, 'STUDENT_SELF_CHECK_IN');
    calls.audits++;
    calls.auditEntries.push(entry);
    if (auditFails) throw new Error('audit unavailable');
  } };
  return { service: new PortalService(prisma, audit), calls, state: () => ({ status, checkedInAt }) };
}

test('C02 mobile self check-in is tenant-scoped, guarded by active enrolment and audited', async () => {
  const x = fixture();
  const result = await x.service.checkIn('user-a', 'gym-a');
  assert.equal(result.status, 'CHECKED_IN');
  assert.equal(x.calls.updates.length, 1);
  assert.equal(x.calls.audits, 1);
  assert.equal(x.calls.lookups[0].status, 'SCHEDULED');
});

test('C02 concurrent student check-ins only allow a single successful mutation', async () => {
  const x = fixture();
  const results = await Promise.allSettled([
    x.service.checkIn('user-a', 'gym-a'), x.service.checkIn('user-a', 'gym-a'),
  ]);
  const success = results.filter(x => x.status === 'fulfilled');
  const denied = results.filter(x => x.status === 'rejected');
  assert.equal(success.length, 1);
  assert.equal(denied.length, 1);
  assert.equal(denied[0].reason?.getStatus?.(), 400);
  assert.equal(x.calls.audits, 1);
});

test('C02 suspended student cannot access self check-in even with a booking', async () => {
  const x = fixture({ studentStatus: 'SUSPENDED' });
  await assert.rejects(
    () => x.service.checkIn('user-a', 'gym-a'), /Matrícula inativa não permite check-in/,
  );
  assert.equal(x.calls.lookups.length, 0);
  assert.equal(x.calls.updates.length, 0);
});

test('C02 no booking for today does not mutate or audit a check-in', async () => {
  const x = fixture({ denyBooking: true });
  await assert.rejects(
    () => x.service.checkIn('user-a', 'gym-a'), /Nenhum agendamento para hoje/,
  );
  assert.equal(x.calls.updates.length, 0);
  assert.equal(x.calls.audits, 0);
});

test('C02 failed self check-in audit rolls back the status update', async () => {
  const x = fixture({ auditFails: true });
  await assert.rejects(
    () => x.service.checkIn('user-a', 'gym-a'), /audit unavailable/,
  );
  assert.equal(x.state().status, 'SCHEDULED');
});

test('gym civil day is independent of host timezone, including midnight and DST', () => {
  for (const [instant, zone, key, following] of [
    ['2026-12-09T02:59:59.999Z', 'America/Sao_Paulo', '2026-12-08', '2026-12-09'],
    ['2026-12-09T03:00:00.000Z', 'America/Sao_Paulo', '2026-12-09', '2026-12-10'],
    ['2026-12-08T10:00:00.000Z', 'Pacific/Kiritimati', '2026-12-09', '2026-12-10'],
    ['2026-03-08T06:59:59.999Z', 'America/New_York', '2026-03-08', '2026-03-09'],
    ['2026-03-08T07:00:00.000Z', 'America/New_York', '2026-03-08', '2026-03-09'],
    ['2026-11-01T05:59:59.999Z', 'America/New_York', '2026-11-01', '2026-11-02'],
    ['2026-11-01T06:00:00.000Z', 'America/New_York', '2026-11-01', '2026-11-02'],
    ['2028-02-29T21:00:00.000Z', 'UTC', '2028-02-29', '2028-03-01'],
  ]) {
    const { start, end } = gymBookingCivilDay(new Date(instant), zone);
    assert.equal(start.toISOString(), key + 'T00:00:00.000Z');
    assert.equal(end.toISOString(), following + 'T00:00:00.000Z');
  }
  for (const zone of ['', 'Invalid/Zone', undefined]) {
    assert.throws(() => gymBookingCivilDay(new Date('2026-12-08T12:00:00Z'), zone), e => e.getStatus() === 400);
  }
});

test('self check-in uses the gym date, half-open legacy range and one real audited instant', async () => {
  const OriginalDate = globalThis.Date;
  const fixed = OriginalDate.parse('2026-12-09T02:59:59.999Z');
  class FixedDate extends OriginalDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  }
  globalThis.Date = FixedDate;
  try {
    const bookingDate = new Date('2026-12-08T23:59:59.999Z');
    const x = fixture({ bookingDate });
    const result = await x.service.checkIn('user-a', 'gym-a');
    assert.equal(result.checkedInAt.toISOString(), '2026-12-09T02:59:59.999Z');
    assert.deepEqual(x.calls.lookups[0].date, {
      gte: new Date('2026-12-08T00:00:00Z'), lt: new Date('2026-12-09T00:00:00Z'),
    });
    assert.deepEqual(x.calls.updates[0].date, x.calls.lookups[0].date);
    assert.deepEqual(x.calls.auditEntries[0].next, {
      status: 'CHECKED_IN', checkedInAt: result.checkedInAt.toISOString(),
      civilDay: '2026-12-08', timezone: 'America/Sao_Paulo',
    });
    const wrong = fixture({ bookingDate: new Date('2026-12-09T00:00:00Z') });
    await assert.rejects(() => wrong.service.checkIn('user-a', 'gym-a'), /Nenhum agendamento para hoje/);
    assert.equal(wrong.calls.updates.length, 0);
    assert.equal(wrong.calls.audits, 0);
  } finally {
    globalThis.Date = OriginalDate;
  }
});

test('self check-in with invalid gym timezone fails before booking lookup or mutation', async () => {
  const x = fixture({ timezone: 'Invalid/Zone' });
  await assert.rejects(() => x.service.checkIn('user-a', 'gym-a'), e => e.getStatus() === 400);
  assert.equal(x.calls.gymReads.length, 1);
  assert.equal(x.calls.lookups.length, 0);
  assert.equal(x.calls.updates.length, 0);
  assert.equal(x.calls.audits, 0);
});
