import { fixtureCnpj } from './fixture-cnpj.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import { DAY, login, plus, request } from '../scripts/b6-e2e-lib.mjs';

const prisma = new PrismaClient();
const require = createRequire(import.meta.url);
const { AuditService } = require('../dist/src/common/audit/audit.service.js');
const { ManagerAlertsService } = require('../dist/src/modules/manager-alerts/manager-alerts.service.js');
const { ManagerAlertProducersService } = require('../dist/src/modules/manager-alerts/manager-alert-producers.service.js');

async function createTenant(label) {
  const suffix = randomUUID().slice(0, 8);
  const password = process.env.B6_OWNER_PASSWORD;
  assert.ok(password);
  const email = `b6-${label}-${suffix}@example.com`;
  const trial = (await request('/commercial/trial/start', {
    method: 'POST',
    expected: 201,
    body: {
      requestId: randomUUID(),
      email,
      password,
      name: `B6 ${label} Owner`,
      cnpj: fixtureCnpj(), gymName: `B6 ${label} ${suffix}`,
      timezone: 'America/Sao_Paulo',
    },
  })).payload;
  return { suffix, email, password, trial, owner: await login(email, password) };
}

test('B6 live operational domain, RBAC, cross-tenant and student/mobile parity', async () => {
  const a = await createTenant('ops-a');
  const b = await createTenant('ops-b');
  const staffPassword = process.env.B6_STAFF_PASSWORD;
  const studentPassword = process.env.B6_STUDENT_PASSWORD;
  assert.ok(staffPassword && studentPassword);

  await request('/users', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 400,
    body: {
      email: `weak-${a.suffix}@example.com`,
      password: 'weakpass',
      name: 'Weak Staff',
      roleName: 'TRAINER',
    },
  });

  const roles = {
    manager: `manager-${a.suffix}@example.com`,
    trainer: `trainer-${a.suffix}@example.com`,
    reception: `reception-${a.suffix}@example.com`,
  };
  for (const [roleName, email] of [
    ['MANAGER', roles.manager],
    ['TRAINER', roles.trainer],
    ['RECEPTION', roles.reception],
  ]) {
    await request('/users', {
      method: 'POST',
      token: a.owner.access_token,
      expected: 201,
      body: {
        email,
        password: staffPassword,
        name: `B6 ${roleName}`,
        roleName,
      },
    });
  }

  const manager = await login(roles.manager, staffPassword);
  const trainer = await login(roles.trainer, staffPassword);
  const reception = await login(roles.reception, staffPassword);
  const managerTeam = (await request('/users', { token: manager.access_token, expected: 200 })).payload;
  assert.deepEqual(
    managerTeam.map((member) => member.email).sort(),
    [roles.reception, roles.trainer].sort(),
  );
  assert.equal(managerTeam.some((member) => member.email === a.email), false);
  assert.equal(managerTeam.some((member) => member.email === roles.manager), false);
  // Security regression: a MANAGER must not escalate to an OWNER membership.
  await request('/users', {
    method: 'POST',
    token: manager.access_token,
    expected: 403,
    body: {
      email: `unauthorized-owner-${a.suffix}@example.com`,
      password: staffPassword,
      name: 'Unauthorized Owner',
      roleName: 'OWNER',
    },
  });

  // No employee role may read the owner's financial ledger, even by direct API call.
  for (const [roleName, token] of [
    ['MANAGER', manager.access_token],
    ['RECEPTION', reception.access_token],
    ['TRAINER', trainer.access_token],
  ]) {
    await request('/financial/accounts', { token, expected: 403 });
    await request('/financial/charges', { token, expected: 403 });
  }

  const studentEmail = `student-${a.suffix}@example.com`;
  const created = (await request('/students', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 201,
    body: {
      name: 'B6 Student',
      email: studentEmail,
      goal: 'HIPERTROFIA',
      level: 'INTERMEDIARIO',
      consentHealth: true,
    },
  })).payload;

  await request('/student-onboarding/accept-invite', {
    method: 'POST',
    expected: 400,
    body: { token: created.onboarding.token, password: 'weakpass' },
  });
  await request('/student-onboarding/accept-invite', {
    method: 'POST',
    expected: 201,
    body: { token: created.onboarding.token, password: studentPassword },
  });
  const student = await login(studentEmail, studentPassword);
  await request('/students', { token: student.access_token, expected: 403 });

  await request(`/equipments?gymId=${b.trial.gymId}`, {
    token: a.owner.access_token,
    expected: [400, 403, 404],
  });
  await request(`/students/${created.id}`, {
    token: b.owner.access_token,
    expected: 404,
  });

  const platformAdmin = await login('b6-admin@example.com', process.env.B6_ADMIN_PASSWORD);
  const exerciseDraft = { name: `B6 Exercise ${a.suffix}`, muscleGroup: 'Peito', level: 'INTERMEDIARIO' };
  for (const operator of [a.owner, b.owner, manager, trainer, reception, student, platformAdmin]) {
    await request('/exercises', { method: 'POST', token: operator.access_token, expected: 403, body: exerciseDraft });
  }
  await request('/auth/step-up', { method: 'POST', token: platformAdmin.access_token, expected: 200,
    body: { currentPassword: process.env.B6_ADMIN_PASSWORD } });
  const exercise = (await request('/exercises', {
    method: 'POST', token: platformAdmin.access_token, expected: 201, body: exerciseDraft,
  })).payload;
  const catalogAudit = await prisma.auditLog.findFirstOrThrow({ where: {
    gymId: null, action: 'EXERCISE_CATALOG_CREATED', entityId: exercise.id,
  } });
  assert.ok(catalogAudit.userId);
  // A tenant's reauthentication cannot grant platform-wide publication.
  await request('/auth/step-up', { method: 'POST', token: b.owner.access_token, expected: 200,
    body: { currentPassword: b.password } });
  await request('/exercises', { method: 'POST', token: b.owner.access_token, expected: 403,
    body: { name: `Forbidden ${b.suffix}` } });
  const catalog = (await request('/equipments/catalog?search=IRON%20B6%20Bench', {
    token: a.owner.access_token,
    expected: 200,
  })).payload;
  const catalogItem = catalog.find((item) => item.slug === 'iron-b6-bench-canonical');
  assert.ok(catalogItem, 'canonical B6 equipment catalog item missing');
  const selectedEquipment = (await request('/equipments/catalog/selection', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 201,
    body: { catalogItemIds: [catalogItem.id] },
  })).payload;
  assert.equal(selectedEquipment.length, 1);
  const equipment = selectedEquipment[0];
  // ALERTAS-1: mutate the real equipment, then exercise the inbox over authenticated HTTP.
  const maintenance = (await request(`/equipments/${equipment.id}/operational-status`, {
    method: 'POST', token: manager.access_token, expected: 201, body: { status: 'MAINTENANCE' },
  })).payload;
  assert.equal(maintenance.operationalStatus, 'MAINTENANCE');
  assert.equal(maintenance.gymId, a.trial.gymId);
  await request(`/equipments/${equipment.id}/operational-status`, { method: 'POST', token: trainer.access_token, expected: 403, body: { status: 'OUT_OF_SERVICE' } });
  await request(`/equipments/${equipment.id}/operational-status`, { method: 'POST', token: b.owner.access_token, expected: 404, body: { status: 'OUT_OF_SERVICE' } });
  await request(`/equipments/${equipment.id}/operational-status`, { method: 'POST', token: a.owner.access_token, expected: 400, body: { status: 'INVALID' } });
  // Disposable database fault injection: a valid owner session cannot bypass a revoked grant.
  const inventorySubscription = await prisma.tenantProductSubscription.findFirstOrThrow({ where: { gymId: a.trial.gymId, status: 'ACTIVE' } });
  await prisma.tenantProductSubscription.update({ where: { id: inventorySubscription.id }, data: { status: 'SUSPENDED' } });
  try {
    await request(`/equipments/${equipment.id}/operational-status`, { method: 'POST', token: a.owner.access_token, expected: 403, body: { status: 'OUT_OF_SERVICE' } });
  } finally {
    await prisma.tenantProductSubscription.update({ where: { id: inventorySubscription.id }, data: { status: 'ACTIVE' } });
  }
  const producers = new ManagerAlertProducersService(new ManagerAlertsService(prisma, new AuditService(prisma)));
  const produced = await producers.equipmentProblem({ gymId: maintenance.gymId, eventId: `${maintenance.id}:${maintenance.operationalStatusChangedAt}`, resourceId: maintenance.id });
  const inbox = (await request('/manager-alerts?limit=100', { token: a.owner.access_token, expected: 200 })).payload;
  assert.ok(inbox.items.some((item) => item.id === produced.alert.id));
  assert.ok((await request('/manager-alerts/counters', { token: manager.access_token, expected: 200 })).payload.unread >= 1);
  await request('/manager-alerts', { token: trainer.access_token, expected: 403 });
  await request('/manager-alerts', { token: reception.access_token, expected: 403 });
  await request('/manager-alerts', { token: student.access_token, expected: 403 });
  await request('/manager-alerts', { expected: 401 });
  await request('/manager-alerts', { token: platformAdmin.access_token, expected: 403 });
  await request(`/equipments/${equipment.id}/operational-status`, { method: 'POST', token: platformAdmin.access_token, expected: 403, body: { status: 'OUT_OF_SERVICE' } });
  await request(`/manager-alerts/${produced.alert.id}/read`, { method: 'PATCH', token: b.owner.access_token, expected: 404 });
  await request(`/manager-alerts/${produced.alert.id}/read`, { method: 'PATCH', token: manager.access_token, expected: 200 });
  assert.equal((await request(`/manager-alerts/${produced.alert.id}/acknowledge`, { method: 'PATCH', token: manager.access_token, expected: 200 })).payload.status, 'ACKNOWLEDGED');
  assert.equal((await request(`/manager-alerts/${produced.alert.id}/resolve`, { method: 'PATCH', token: a.owner.access_token, expected: 200 })).payload.status, 'RESOLVED');
  await request('/manager-alerts/preferences/EQUIPMENT', { method: 'PUT', token: a.owner.access_token, expected: 400, body: { pushEnabled: true } });
  await request(`/equipments/${equipment.id}/operational-status`, { method: 'POST', token: a.owner.access_token, expected: 201, body: { status: 'OPERATIONAL' } });
  const assessment = (await request(`/students/${created.id}/assessments`, {
    method: 'POST',
    token: trainer.access_token,
    expected: 201,
    body: {
      weight: 72.5,
      height: 1.74,
      bodyFatPercent: 18.2,
      notes: 'B6 assessment',
    },
  })).payload;
  const workout = (await request('/workouts', {
    method: 'POST',
    token: trainer.access_token,
    expected: 201,
    body: {
      studentId: created.id,
      assessmentId: assessment.id,
      goal: 'Hipertrofia',
      level: 'Intermediario',
      weeklyFrequency: 3,
      sessions: [{
        name: 'Treino A',
        order: 1,
        exercises: [{
          exerciseId: exercise.id,
          equipmentId: equipment.id,
          order: 1,
          sets: 4,
          reps: '10',
          restSeconds: 60,
        }],
      }],
    },
  })).payload;
  assert.equal(workout.status, 'DRAFT');
  for (const [session, count] of [[a.owner, 1], [b.owner, 0]]) {
    const rows = (await request(`/exercises?search=${encodeURIComponent(exerciseDraft.name)}`, { token: session.access_token, expected: 200 })).payload;
    const entry = rows.find(x => x.id === exercise.id);
    assert.equal(entry?._count?.workoutExercises, count);
  }
  const globalRows = (await request(`/exercises?search=${encodeURIComponent(exerciseDraft.name)}`, { token: platformAdmin.access_token, expected: 200 })).payload;
  assert.equal(globalRows.find(x => x.id === exercise.id)?._count, undefined);

  // O8: a professional cannot bypass human review by activating a DRAFT directly.
  await request(`/workouts/${workout.id}/status`, {
    method: 'PATCH',
    token: trainer.access_token,
    expected: 400,
    body: { status: 'ACTIVE' },
  });

  assert.equal((await request(`/workouts/${workout.id}/status`, {
    method: 'PATCH',
    token: trainer.access_token,
    expected: 200,
    body: { status: 'APPROVED' },
  })).payload.status, 'APPROVED');

  assert.equal((await request(`/workouts/${workout.id}/status`, {
    method: 'PATCH',
    token: trainer.access_token,
    expected: 200,
    body: { status: 'ACTIVE' },
  })).payload.status, 'ACTIVE');

  await request('/ai/workout-candidates', {
    method: 'POST',
    token: trainer.access_token,
    expected: [502, 503],
    body: {
      studentId: created.id,
      assessmentId: assessment.id,
      requestId: randomUUID(),
      instructions: 'B6 governed candidate',
    },
  });

  // A deterministic opposite-to-UTC local date, on a disposable academy.
  // Choose a timezone with a safe margin from midnight at the current hour.
  const selfNow = new Date();
  const selfZone = selfNow.getUTCHours() < 11 ? 'Etc/GMT+12' : 'Pacific/Kiritimati';
  const utcKey = selfNow.toISOString().slice(0, 10);
  const localKey = new Intl.DateTimeFormat('en-CA', { timeZone: selfZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(selfNow);
  assert.notEqual(localKey, utcKey);
  const originalGym = await prisma.gym.findUniqueOrThrow({ where: { id: a.trial.gymId } });
  const makeSelfBooking = async (key) => {
    const day = new Date(key + 'T00:00:00.000Z');
    const selfSlot = (await request('/schedule-slots', {
      method: 'POST', token: a.owner.access_token, expected: 201,
      body: { weekday: day.getUTCDay(), startTime: '06:00', endTime: '07:00', capacity: 2, active: true },
    })).payload;
    return (await request('/schedules', { method: 'POST', token: reception.access_token, expected: 201,
      body: { studentId: created.id, slotId: selfSlot.id, date: key } })).payload;
  };
  await prisma.gym.update({ where: { id: a.trial.gymId }, data: { timezone: selfZone } });
  try {
    const localBooking = await makeSelfBooking(localKey);
    const utcBooking = await makeSelfBooking(utcKey);
    const selfResult = (await request('/me/check-in', { method: 'POST', token: student.access_token, expected: 201 })).payload;
    assert.equal(selfResult.id, localBooking.id);
    assert.equal(selfResult.status, 'CHECKED_IN');
    const persisted = await prisma.studentSchedule.findUniqueOrThrow({ where: { id: localBooking.id } });
    assert.equal(persisted.checkedInAt.toISOString(), selfResult.checkedInAt);
    assert.equal((await prisma.studentSchedule.findUniqueOrThrow({ where: { id: utcBooking.id } })).status, 'SCHEDULED');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: {
      gymId: a.trial.gymId, entity: 'StudentSchedule', entityId: localBooking.id, action: 'STUDENT_SELF_CHECK_IN',
    } });
    assert.equal(audit.next.checkedInAt, selfResult.checkedInAt);
    assert.equal(audit.next.civilDay, localKey);
    assert.equal(audit.next.timezone, selfZone);
    await request('/me/check-in', { method: 'POST', token: student.access_token, expected: 400 });
    assert.equal(await prisma.auditLog.count({ where: { entityId: localBooking.id, action: 'STUDENT_SELF_CHECK_IN' } }), 1);
  } finally {
    await prisma.gym.update({ where: { id: a.trial.gymId }, data: { timezone: originalGym.timezone } });
  }

  const slot = (await request('/schedule-slots', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 201,
    body: {
      weekday: 1,
      startTime: '08:00',
      endTime: '09:00',
      capacity: 10,
      active: true,
    },
  })).payload;
  const bookingDate = plus(new Date(), DAY);
  while (bookingDate.getUTCDay() !== slot.weekday) {
    bookingDate.setUTCDate(bookingDate.getUTCDate() + 1);
  }
  const booking = (await request('/schedules', {
    method: 'POST',
    token: reception.access_token,
    expected: 201,
    body: {
      studentId: created.id,
      slotId: slot.id,
      date: bookingDate.toISOString(),
    },
  })).payload;
  await request(`/schedules/${booking.id}/check-in`, {
    method: 'PATCH',
    token: reception.access_token,
    expected: 200,
  });

  // A civil date is a single occurrence, regardless of timestamp supplied.
  // Real PostgreSQL concurrency, not mocked counters.
  const civilDay = bookingDate.toISOString().slice(0, 10);
  assert.equal(booking.date, civilDay + 'T00:00:00.000Z');
  const bookAt = (studentId, slotId, date, expected = [201, 400, 409], token = reception.access_token) =>
    request('/schedules', { method: 'POST', token, expected, body: { studentId, slotId, date } });
  await bookAt(created.id, slot.id, civilDay + 'T23:59:59.999Z', 400);
  await bookAt(created.id, slot.id, civilDay + 'T23:00:00-03:00', 400);
  await bookAt(created.id, slot.id, civilDay, 404, b.owner.access_token);
  const capacityStudent = await prisma.student.create({ data: { gymId: a.trial.gymId, status: 'ACTIVE' } });
  const raceSlot = (await request('/schedule-slots', {
    method: 'POST', token: a.owner.access_token, expected: 201,
    body: { weekday: slot.weekday, startTime: '10:00', endTime: '11:00', capacity: 1, active: true },
  })).payload;
  const sameOccurrence = [
    { studentId: created.id, date: civilDay + 'T01:00:00Z' },
    { studentId: capacityStudent.id, date: civilDay + 'T20:00:00Z' },
  ];
  const competing = await Promise.all(sameOccurrence.map(x => bookAt(x.studentId, raceSlot.id, x.date)));
  assert.equal(competing.filter(x => x.status === 201).length, 1);
  assert.equal(competing.filter(x => x.status !== 201).length, 1);
  const occupied = await prisma.studentSchedule.findMany({ where: { slotId: raceSlot.id } });
  assert.equal(occupied.length, 1);
  assert.equal(occupied[0].date.toISOString(), civilDay + 'T00:00:00.000Z');

  const duplicateSlot = (await request('/schedule-slots', {
    method: 'POST', token: a.owner.access_token, expected: 201,
    body: { weekday: slot.weekday, startTime: '11:00', endTime: '12:00', capacity: 3, active: true },
  })).payload;
  const duplicates = await Promise.all([
    bookAt(created.id, duplicateSlot.id, civilDay),
    bookAt(created.id, duplicateSlot.id, civilDay + 'T17:00:00Z'),
  ]);
  assert.equal(duplicates.filter(x => x.status === 201).length, 1);
  assert.equal(await prisma.studentSchedule.count({ where: { slotId: duplicateSlot.id } }), 1);

  // Existing non-midnight rows are included, without rewriting history.
  const legacySlot = (await request('/schedule-slots', {
    method: 'POST', token: a.owner.access_token, expected: 201,
    body: { weekday: slot.weekday, startTime: '12:00', endTime: '13:00', capacity: 1, active: true },
  })).payload;
  const legacy = await prisma.studentSchedule.create({ data: {
    studentId: created.id, slotId: legacySlot.id, date: new Date(civilDay + 'T15:00:00Z'),
  } });
  await bookAt(created.id, legacySlot.id, civilDay, 400);
  await bookAt(capacityStudent.id, legacySlot.id, civilDay + 'T21:00:00Z', 400);
  assert.equal(await prisma.studentSchedule.count({ where: { slotId: legacySlot.id } }), 1);
  assert.equal((await prisma.studentSchedule.findUniqueOrThrow({ where: { id: legacy.id } })).date.toISOString(), civilDay + 'T15:00:00.000Z');

  const device = await prisma.accessDevice.create({
    data: {
      gymId: a.trial.gymId,
      name: 'B6 Gate',
      type: 'QR_CODE',
      active: true,
    },
  });
  const deviceToken = (await request(`/access/devices/${device.id}/token`, {
    method: 'POST',
    token: a.owner.access_token,
    expected: 201,
  })).payload;
  const credential = (await request('/access/credentials', {
    method: 'POST',
    token: reception.access_token,
    expected: 201,
    body: { studentId: created.id, type: 'QR_CODE' },
  })).payload;
  const nonce = `b6-${randomUUID()}`;
  const scan = {
    qrToken: credential.qrToken,
    deviceId: device.id,
    deviceToken: deviceToken.deviceToken,
    nonce,
    timestamp: Date.now(),
  };
  const assertScanAudit = async (decision) => {
    assert.ok(decision.eventId);
    const event = await prisma.accessEvent.findUniqueOrThrow({ where: { id: decision.eventId } });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { gymId: a.trial.gymId, entity: 'AccessEvent', entityId: event.id, action: 'ACCESS_DECISION_RECORDED' },
    });
    assert.equal(event.gymId, a.trial.gymId);
    assert.equal(event.allowed, decision.allowed);
    assert.equal(event.denialReason, decision.denialReason);
    assert.equal(audit.next.allowed, decision.allowed);
    assert.equal(audit.next.denialReason, decision.denialReason);
  };
  const freshScan = async (changes = {}) => (await request('/access/scan', {
    method: 'POST', expected: 201,
    body: { ...scan, nonce: `b6-${randomUUID()}`, timestamp: Date.now(), ...changes },
  })).payload;
  // A profile alone is not a paid/eligible membership. Preserve the old
  // scenario as a negative HTTP assertion, instead of bypassing policy.
  const noPlan = (await request('/access/scan', {
    method: 'POST', expected: 201, body: scan,
  })).payload;
  assert.equal(noPlan.allowed, false);
  assert.equal(noPlan.denialReason, 'Plano do aluno não elegível');
  await assertScanAudit(noPlan);
  const replay = (await request('/access/scan', {
    method: 'POST',
    expected: 201,
    body: { ...scan, timestamp: Date.now() },
  })).payload;
  assert.equal(replay.allowed, false);
  assert.equal(replay.denialReason, 'Replay detectado');
  await assertScanAudit(replay);

  await request('/financial/accounts', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 403,
    body: { name: 'B6 Caixa bloqueado', type: 'CASH', initialBalance: 0 },
  });
  await request('/auth/step-up', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 200,
    body: { currentPassword: a.password },
  });

  const account = (await request('/financial/accounts', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 201,
    body: { name: 'B6 Caixa', type: 'CASH', initialBalance: 0 },
  })).payload;
  await request('/financial/subscriptions', {
    method: 'POST',
    token: reception.access_token,
    expected: 403,
    body: {
      studentId: created.id,
      planName: 'Mensal B6',
      amount: 14990,
      nextBillingAt: plus(new Date(), 30 * DAY).toISOString(),
    },
  });
  const plan = (await request('/financial/subscriptions', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 201,
    body: {
      studentId: created.id,
      planName: 'Mensal B6',
      amount: 14990,
      nextBillingAt: plus(new Date(), 30 * DAY).toISOString(),
    },
  })).payload;
  await request('/financial/charges', {
    method: 'POST',
    token: reception.access_token,
    expected: 403,
    body: {
      studentId: created.id,
      subscriptionId: plan.id,
      amount: 14990,
      dueDate: plus(new Date(), 5 * DAY).toISOString(),
      paymentMethod: 'PIX',
    },
  });
  const charge = (await request('/financial/charges', {
    method: 'POST',
    token: a.owner.access_token,
    expected: 201,
    body: {
      studentId: created.id,
      subscriptionId: plan.id,
      amount: 14990,
      dueDate: plus(new Date(), 5 * DAY).toISOString(),
      paymentMethod: 'PIX',
    },
  })).payload;
  await request(`/financial/charges/${charge.id}/pay`, {
    method: 'PATCH',
    token: reception.access_token,
    expected: 403,
    body: { accountId: account.id, paymentMethod: 'PIX' },
  });
  await request(`/financial/charges/${charge.id}/pay`, {
    method: 'PATCH',
    token: a.owner.access_token,
    expected: 200,
    body: { accountId: account.id, paymentMethod: 'PIX' },
  });

  // The same real QR now authorizes only after the canonical membership and
  // settlement exist. Both outcomes must have matching durable audit rows.
  const allowed = await freshScan();
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.student.id, created.id);
  await assertScanAudit(allowed);

  const concurrentNonce = `b6-${randomUUID()}`;
  const concurrent = await Promise.all([
    freshScan({ nonce: concurrentNonce }), freshScan({ nonce: concurrentNonce }),
  ]);
  assert.equal(concurrent.filter(x => x.allowed).length, 1);
  assert.equal(concurrent.find(x => !x.allowed).denialReason, 'Replay detectado');
  for (const result of concurrent) await assertScanAudit(result);
  assert.equal(await prisma.accessScanNonce.count({ where: { deviceId: device.id, nonce: concurrentNonce } }), 1);

  // Disposable PostgreSQL fault injection with restoration, not a real
  // suspension/payment. The canonical QR decision must be denied.
  await prisma.gym.update({ where: { id: a.trial.gymId }, data: { active: false } });
  try {
    const inactiveGym = await freshScan();
    assert.equal(inactiveGym.allowed, false);
    assert.equal(inactiveGym.denialReason, 'Academia inativa');
    await assertScanAudit(inactiveGym);
  } finally {
    await prisma.gym.update({ where: { id: a.trial.gymId }, data: { active: true } });
  }
  const previousBilling = await prisma.subscription.findUniqueOrThrow({ where: { id: plan.id } });
  await prisma.subscription.update({ where: { id: plan.id }, data: { nextBillingAt: new Date(Date.now() - DAY) } });
  try {
    const expired = await freshScan();
    assert.equal(expired.allowed, false);
    assert.equal(expired.denialReason, 'Plano do aluno não elegível');
    await assertScanAudit(expired);
  } finally {
    await prisma.subscription.update({ where: { id: plan.id }, data: { nextBillingAt: previousBilling.nextBillingAt } });
  }
  const overdue = await prisma.charge.create({ data: {
    gymId: a.trial.gymId, studentId: created.id, subscriptionId: plan.id,
    amount: 14990, dueDate: new Date(Date.now() - DAY), status: 'PENDING',
  } });
  try {
    const denied = await freshScan();
    assert.equal(denied.allowed, false);
    assert.equal(denied.denialReason, 'Mensalidade vencida: procure a recepção');
    await assertScanAudit(denied);
  } finally {
    await prisma.charge.delete({ where: { id: overdue.id } });
  }

  const otherDevice = await prisma.accessDevice.create({
    data: { gymId: b.trial.gymId, name: 'B6 Gate B', type: 'QR_CODE', active: true },
  });
  const otherToken = (await request(`/access/devices/${otherDevice.id}/token`, {
    method: 'POST', token: b.owner.access_token, expected: 201,
  })).payload;
  const foreign = await freshScan({ deviceId: otherDevice.id, deviceToken: otherToken.deviceToken });
  assert.equal(foreign.allowed, false);
  assert.equal(foreign.denialReason, 'Credencial inválida');
  assert.equal(foreign.student, null);
  const foreignEvent = await prisma.accessEvent.findUniqueOrThrow({ where: { id: foreign.eventId } });
  assert.equal(foreignEvent.gymId, b.trial.gymId);
  assert.equal(foreignEvent.studentId, null);
  const foreignAudit = await prisma.auditLog.findFirstOrThrow({
    where: { gymId: b.trial.gymId, entity: 'AccessEvent', entityId: foreign.eventId, action: 'ACCESS_DECISION_RECORDED' },
  });
  assert.equal(foreignAudit.next.studentId, null);
  assert.equal(foreignAudit.next.allowed, false);

  // Tenant B can access its own ledger, but never see tenant A's settled charge.
  await request('/auth/step-up', {
    method: 'POST',
    token: b.owner.access_token,
    expected: 200,
    body: { currentPassword: b.password },
  });
  const otherTenantCharges = (await request('/financial/charges', {
    token: b.owner.access_token,
    expected: 200,
  })).payload;
  assert.ok(Array.isArray(otherTenantCharges));
  assert.equal(otherTenantCharges.some((entry) => entry.id === charge.id), false);


  assert.equal((await request('/me/profile', {
    token: student.access_token,
    expected: 200,
  })).payload.email, studentEmail);
  assert.ok((await request('/me/workouts', {
    token: student.access_token,
    expected: 200,
  })).payload.some((item) => item.id === workout.id));
  assert.ok((await request('/me/assessments', {
    token: student.access_token,
    expected: 200,
  })).payload.some((item) => item.id === assessment.id));
  assert.ok((await request('/me/schedules', {
    token: student.access_token,
    expected: 200,
  })).payload.some((item) => item.id === booking.id));
  assert.ok((await request('/me/charges', {
    token: student.access_token,
    expected: 200,
  })).payload.some((item) => item.id === charge.id));
}, { timeout: 60000 });

test.after(async () => {
  await prisma.$disconnect();
});
