import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  SchedulesService, bookingCivilDay,
} = require('../dist/src/modules/schedules/schedules.service.js');

function serviceWith(prisma) {
  return new SchedulesService(prisma);
}

test('O9 rejects inverted slot time ranges before persistence', async () => {
  let created = false;
  const service = serviceWith({
    gym: { findFirst: async () => ({ id: 'gym-a' }) },
    scheduleSlot: {
      create: async () => {
        created = true;
        return {};
      },
    },
  });

  await assert.rejects(
    () =>
      service.createSlot(
        {
          weekday: 1,
          startTime: '18:00',
          endTime: '17:00',
          capacity: 10,
        },
        'gym-a',
      ),
    /Horário inicial deve ser anterior/,
  );
  assert.equal(created, false);
});

test('O9 rejects booking when date weekday diverges from the canonical slot', async () => {
  let created = false;
  const tx = {
    student: { findFirst: async () => ({ id: 'student-a', status: 'ACTIVE' }) },
    scheduleSlot: {
      findFirst: async () => ({
        id: 'slot-a',
        gymId: 'gym-a',
        weekday: 1,
        capacity: 10,
      }),
    },
    studentSchedule: {
      findFirst: async () => null,
      count: async () => 0,
      create: async () => {
        created = true;
        return {};
      },
    },
  };
  const service = serviceWith({
    $transaction: async (handler) => handler(tx),
  });

  await assert.rejects(
    () =>
      service.book(
        {
          studentId: 'student-a',
          slotId: 'slot-a',
          date: '2026-09-29',
        },
        'gym-a',
      ),
    /Data escolhida não corresponde ao dia da semana do horário/,
  );
  assert.equal(created, false);
});

test('O9 accepts booking on the slot weekday and keeps serializable capacity flow', async () => {
  let isolationLevel = null;
  let created = null;
  const tx = {
    student: { findFirst: async () => ({ id: 'student-a', status: 'ACTIVE' }) },
    scheduleSlot: {
      findFirst: async () => ({
        id: 'slot-a',
        gymId: 'gym-a',
        weekday: 1,
        capacity: 10,
      }),
    },
    studentSchedule: {
      findFirst: async () => null,
      count: async () => 3,
      create: async (args) => {
        created = args;
        return { id: 'booking-a' };
      },
    },
  };
  const service = serviceWith({
    $transaction: async (handler, options) => {
      isolationLevel = options?.isolationLevel;
      return handler(tx);
    },
  });

  const result = await service.book(
    {
      studentId: 'student-a',
      slotId: 'slot-a',
      date: '2026-09-28',
    },
    'gym-a',
  );

  assert.equal(result.id, 'booking-a');
  assert.equal(isolationLevel, 'Serializable');
  assert.equal(created.data.studentId, 'student-a');
  assert.equal(created.data.slotId, 'slot-a');
  assert.equal(created.data.date.toISOString(), '2026-09-28T00:00:00.000Z');
});


test('booking day is canonical for legacy UTC timestamp forms and strictly validates calendar input', () => {
  for (const date of ['2026-09-28', '2026-09-28T00:00:00.000Z', '2026-09-28T23:59:59.999Z', '2026-09-28T17:30:00+00:00']) {
    const { start, end } = bookingCivilDay(date);
    assert.equal(start.toISOString(), '2026-09-28T00:00:00.000Z');
    assert.equal(end.toISOString(), '2026-09-29T00:00:00.000Z');
  }
  assert.equal(bookingCivilDay('2028-02-29').end.toISOString(), '2028-03-01T00:00:00.000Z');
  for (const invalid of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-09-28T24:00:00Z', '2026-09-28T23:00:00-03:00', '2026-09-28T12:00:00', '', undefined]) {
    assert.throws(() => bookingCivilDay(invalid), error => error?.getStatus?.() === 400);
  }
});

test('booking matches all legacy timestamps of the same slot/day with both tenant relations', async () => {
  const queries = [];
  const tx = {
    student: { findFirst: async () => ({ id: 'student-a', status: 'ACTIVE' }) },
    scheduleSlot: { findFirst: async () => ({ id: 'slot-a', gymId: 'gym-a', weekday: 1, capacity: 1 }) },
    studentSchedule: {
      findFirst: async ({ where }) => { queries.push(where); return null; },
      count: async ({ where }) => { queries.push(where); return 1; },
      create: async () => assert.fail('must not book a full occurrence'),
    },
  };
  const service = serviceWith({ $transaction: async (operation, options) => {
    assert.equal(options.isolationLevel, 'Serializable'); return operation(tx);
  } });
  await assert.rejects(() => service.book({ studentId: 'student-a', slotId: 'slot-a', date: '2026-09-28T21:00:00Z' }, 'gym-a'), /Slot lotado/);
  const occurrence = { slotId: 'slot-a', slot: { gymId: 'gym-a' }, student: { gymId: 'gym-a' },
    date: { gte: new Date('2026-09-28T00:00:00Z'), lt: new Date('2026-09-29T00:00:00Z') },
    status: { in: ['SCHEDULED', 'CHECKED_IN'] } };
  assert.deepEqual(queries, [{ ...occurrence, studentId: 'student-a' }, occurrence]);
});

test('booking refuses missing tenant or malformed date before database access and maps repeated serialization conflicts', async () => {
  let attempts = 0;
  const service = serviceWith({ $transaction: async () => {
    attempts++;
    const err = new Error('serialization'); err.code = 'P2034'; throw err;
  } });
  const dto = { studentId: 'student-a', slotId: 'slot-a', date: '2026-09-28' };
  await assert.rejects(() => service.book(dto, undefined), e => e.getStatus() === 403);
  await assert.rejects(() => service.book({ ...dto, date: '2026-09-31' }, 'gym-a'), e => e.getStatus() === 400);
  assert.equal(attempts, 0);
  await assert.rejects(() => service.book(dto, 'gym-a'), e => e.getStatus() === 409);
  assert.equal(attempts, 3);
});

test('A03-03 booking denies all non-active student statuses before any slot or capacity read', async () => {
  const input = { studentId: 'student-a', slotId: 'slot-a', date: '2026-09-28' };
  for (const status of ['INACTIVE', 'SUSPENDED', 'CANCELED', undefined]) {
    let transactions = 0, writes = 0;
    const service = serviceWith({ $transaction: async (operation, options) => {
      transactions++;
      assert.equal(options.isolationLevel, 'Serializable');
      return operation({
        student: { findFirst: async ({ where }) => {
          assert.deepEqual(where, { id: 'student-a', gymId: 'gym-a' });
          return { id: 'student-a', status };
        } },
        scheduleSlot: { findFirst: async () => assert.fail('invalid enrollment reached slot lookup') },
        studentSchedule: {
          findFirst: async () => assert.fail('invalid enrollment reached duplicate lookup'),
          count: async () => assert.fail('invalid enrollment reached capacity lookup'),
          create: async () => { writes++; },
        },
      });
    } });
    await assert.rejects(() => service.book(input, 'gym-a'), e => e.getStatus() === 400 && /matrícula ativa/.test(e.message));
    assert.equal(transactions, 1);
    assert.equal(writes, 0);
  }
});

test('A03-03 serialization retry rechecks enrollment status rather than reusing an earlier active grant', async () => {
  let attempts = 0, writes = 0;
  const service = serviceWith({ $transaction: async (operation, options) => {
    attempts++;
    assert.equal(options.isolationLevel, 'Serializable');
    return operation({
      student: { findFirst: async () => ({ id: 'student-a', status: attempts === 1 ? 'ACTIVE' : 'SUSPENDED' }) },
      scheduleSlot: { findFirst: async () => ({ id: 'slot-a', weekday: 1, capacity: 2 }) },
      studentSchedule: {
        findFirst: async () => null,
        count: async () => 0,
        create: async () => {
          writes++;
          const error = new Error('serialization conflict'); error.code = 'P2034'; throw error;
        },
      },
    });
  } });
  await assert.rejects(() => service.book({ studentId: 'student-a', slotId: 'slot-a', date: '2026-09-28' }, 'gym-a'), e => e.getStatus() === 400 && /matrícula ativa/.test(e.message));
  assert.equal(attempts, 2);
  assert.equal(writes, 1);
});
