import { fixtureCnpj } from './fixture-cnpj.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import { DAY, login, plus, request } from '../scripts/b6-e2e-lib.mjs';
import { auditLegacyUniqueness, readLegacyUniqueness } from '../scripts/audit-legacy-uniqueness.mjs';

const prisma = new PrismaClient();
const require = createRequire(import.meta.url);
const { AuditService } = require('../dist/src/common/audit/audit.service.js');
const { UsersService } = require('../dist/src/modules/users/users.service.js');
const { GymsService } = require('../dist/src/modules/gyms/gyms.service.js');
const { AssessmentsService } = require('../dist/src/modules/assessments/assessments.service.js');
const { WorkoutsService } = require('../dist/src/modules/workouts/workouts.service.js');
const { AccessService } = require('../dist/src/modules/access/access.service.js');
const { DashboardService } = require('../dist/src/modules/dashboard/dashboard.service.js');
const { FinancialService } = require('../dist/src/modules/financial/financial.service.js');
const { AuthSecurityService } = require('../dist/src/modules/auth/auth-security.service.js');
const { ConfigService } = require('@nestjs/config');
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

  // A03-07: verify real PostgreSQL uniqueness, role scope and durable action
  // emission without sending a physical email.
  const invitationEmail = `atomic-invite-${a.suffix}@example.com`;
  const inviteBody = { email: invitationEmail, name: 'Atomic invitation', roleName: 'TRAINER' };
  const sendInvite = (body, expected, token = a.owner.access_token) =>
    request('/users/invite', { method: 'POST', token, expected, body });
  await sendInvite({ ...inviteBody, gymId: b.trial.gymId }, 403);
  await sendInvite({ ...inviteBody, roleName: 'MANAGER' }, 403, manager.access_token);
  await request('/users', { method: 'POST', token: a.owner.access_token, expected: 400,
    body: { email: invitationEmail, name: 'No membership', password: staffPassword } });
  assert.equal(await prisma.user.count({ where: { email: invitationEmail } }), 0);
  const race = await Promise.all([
    sendInvite(inviteBody, [201, 409]),
    sendInvite({ ...inviteBody, email: invitationEmail.toUpperCase() }, [201, 409]),
  ]);
  assert.equal(race.filter(x => x.status === 201).length, 1);
  assert.equal(race.filter(x => x.status === 409).length, 1);
  const invitation = race.find(x => x.status === 201).payload;
  assert.deepEqual(invitation.invitation, { accepted: true, delivery: 'PASSWORD_SETUP_EMAIL' });
  assert.equal(invitation.email, invitationEmail);
  assert.deepEqual(Object.keys(invitation).sort(), ['email', 'id', 'invitation', 'name']);
  assert.equal(await prisma.user.count({ where: { email: { equals: invitationEmail, mode: 'insensitive' } } }), 1);
  const membership = await prisma.userRole.findMany({ where: { userId: invitation.id }, include: { role: true } });
  assert.equal(membership.length, 1);
  assert.equal(membership[0].gymId, a.trial.gymId);
  assert.equal(membership[0].role.name, 'TRAINER');
  const actions = await prisma.authActionToken.findMany({ where: { userId: invitation.id, kind: 'PASSWORD_RESET' } });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].targetEmail, invitationEmail);
  assert.equal(actions[0].deliveryStatus, 'PENDING');
  assert.ok(actions[0].deliveryCiphertext && actions[0].tokenHash && !actions[0].consumedAt);
  const invitationAudits = await prisma.auditLog.findMany({ where: {
    gymId: a.trial.gymId,
    OR: [{ entityId: invitation.id }, { entityId: membership[0].id }, { entityId: actions[0].id }],
  } });
  assert.deepEqual(invitationAudits.map(x => x.action).sort(),
    ['AUTH_PASSWORD_RESET_REQUESTED', 'USER_CREATED', 'USER_INVITE_REQUESTED', 'USER_ROLE_ASSIGNED']);
  const inviteAudit = invitationAudits.find(x => x.action === 'USER_INVITE_REQUESTED');
  assert.equal(inviteAudit.next.actionId, actions[0].id);
  assert.equal(inviteAudit.next.deliveryStatus, 'PENDING');
  const exposed = JSON.stringify({ invitation, invitationAudits });
  assert.ok(!exposed.includes(actions[0].tokenHash));
  assert.ok(!exposed.includes(actions[0].deliveryCiphertext));

  // Exercise rollback using actual interactive PostgreSQL transactions.
  // Only the test adapter injects the failure; no DDL or production schema
  // changes are needed. The real token issuer receives the same tx.
  const actor = { id: a.trial.userId, roles: ['OWNER'], activeGymId: a.trial.gymId,
    gymId: a.trial.gymId, scope: 'tenant', isSuperAdmin: false };
  const security = new AuthSecurityService(prisma, new ConfigService(), new AuditService(prisma));
  for (const [kind, failure] of [['create', 'USER_ROLE_ASSIGNED'], ['invite', 'USER_INVITE_REQUESTED']]) {
    const rollbackEmail = `atomic-rollback-${kind}-${a.suffix}@example.com`;
    let rolledBackUserId = null;
    const writtenAuditIds = [];
    const faultAdapter = {
      $transaction: (operation, options) => prisma.$transaction(tx => operation({
        user: tx.user, userRole: tx.userRole, role: tx.role, gym: tx.gym,
        authActionToken: tx.authActionToken,
        auditLog: { create: async args => {
          if (args.data.action === 'USER_CREATED') rolledBackUserId = args.data.entityId;
          if (args.data.action === failure) throw new Error('Injected team audit storage failure');
          const row = await tx.auditLog.create(args);
          writtenAuditIds.push(row.id);
          return row;
        } },
      }), options),
    };
    const service = new UsersService(faultAdapter, security);
    const input = { email: rollbackEmail, name: 'Rollback test', roleName: 'TRAINER' };
    await assert.rejects(() => kind === 'invite'
      ? service.invite(input, actor)
      : service.create({ ...input, password: staffPassword }, actor), /Injected team audit storage failure/);
    assert.ok(rolledBackUserId);
    assert.ok(writtenAuditIds.length > 0);
    assert.equal(await prisma.user.count({ where: { email: rollbackEmail } }), 0);
    assert.equal(await prisma.userRole.count({ where: { userId: rolledBackUserId } }), 0);
    assert.equal(await prisma.authActionToken.count({ where: { userId: rolledBackUserId } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { id: { in: writtenAuditIds } } }), 0);
    // Recovery uses the unchanged public contract, not a bypass of the failed transaction.
    const recovered = kind === 'invite'
      ? await sendInvite(input, 201)
      : await request('/users', { method: 'POST', token: a.owner.access_token, expected: 201,
        body: { ...input, password: staffPassword } });
    assert.equal(recovered.payload.email, rollbackEmail);
    assert.equal(await prisma.userRole.count({ where: { userId: recovered.payload.id, gymId: a.trial.gymId } }), 1);
    assert.equal(await prisma.authActionToken.count({ where: { userId: recovered.payload.id } }), kind === 'invite' ? 1 : 0);
  }

  // A03-07: a person can legitimately work for two academies and also be a
  // student. Preserve distinct roles while refusing ambiguous team mutations.
  const multiEmail = `multi-team-${a.suffix}@example.com`;
  const multi = (await request('/users', { method: 'POST', token: a.owner.access_token, expected: 201,
    body: { email: multiEmail, name: 'Multi-tenant team fixture', password: staffPassword, roleName: 'TRAINER' },
  })).payload;
  const localRoles = Object.fromEntries((await prisma.role.findMany({
    where: { name: { in: ['TRAINER', 'MANAGER', 'RECEPTION', 'STUDENT', 'OWNER'] } },
  })).map(role => [role.name, role.id]));
  const roleA = await prisma.userRole.findFirstOrThrow({ where: { userId: multi.id, gymId: a.trial.gymId } });
  const roleB = await prisma.userRole.create({ data: { userId: multi.id, gymId: b.trial.gymId, roleId: localRoles.MANAGER } });
  const studentRole = await prisma.userRole.create({ data: { userId: multi.id, gymId: a.trial.gymId, roleId: localRoles.STUDENT } });
  const unselected = await login(multiEmail, staffPassword);
  assert.equal(unselected.requires_tenant_selection, true);
  assert.equal(unselected.access_token, undefined);
  assert.deepEqual(new Set(unselected.tenants.map(tenant => tenant.id)), new Set([a.trial.gymId, b.trial.gymId]));
  const multiA = await login(multiEmail, staffPassword, { gymId: a.trial.gymId });
  const multiB = await login(multiEmail, staffPassword, { gymId: b.trial.gymId });
  assert.deepEqual(new Set(multiA.user.roles), new Set(['TRAINER', 'STUDENT']));
  assert.deepEqual(multiB.user.roles, ['MANAGER']);
  const readRoster = async (token) => (await request('/users', { token, expected: 200 })).payload;
  const memberA = (await readRoster(a.owner.access_token)).find(row => row.id === multi.id);
  const memberB = (await readRoster(b.owner.access_token)).find(row => row.id === multi.id);
  assert.equal(memberA.roleName, 'TRAINER');
  assert.equal(memberA.canManage, true);
  assert.deepEqual(new Set(memberA.permissions), new Set(multiA.user.permissions));
  assert.equal(memberB.roleName, 'MANAGER');
  assert.deepEqual(new Set(memberB.permissions), new Set(multiB.user.permissions));
  const mutateTeam = (userId, field, body, token, expected) =>
    request(`/users/${userId}/membership/${field}`, { method: 'PATCH', body, token, expected });
  await mutateTeam(invitation.id, 'status', { active: false }, b.owner.access_token, 404);
  await mutateTeam(multi.id, 'role', { roleName: 'RECEPTION' }, a.owner.access_token, 200);
  assert.equal((await prisma.userRole.findUniqueOrThrow({ where: { id: roleA.id } })).roleId, localRoles.RECEPTION);
  assert.equal((await prisma.userRole.findUniqueOrThrow({ where: { id: roleB.id } })).roleId, localRoles.MANAGER);
  assert.equal((await prisma.userRole.findUniqueOrThrow({ where: { id: studentRole.id } })).roleId, localRoles.STUDENT);
  for (const fixture of [
    { roleId: localRoles.RECEPTION, active: false, ownerStatus: 409, managerStatus: 409 },
    { roleId: localRoles.MANAGER, active: true, ownerStatus: 409, managerStatus: 403 },
    { roleId: localRoles.OWNER, active: false, ownerStatus: 403, managerStatus: 403 },
  ]) {
    const extra = await prisma.userRole.create({ data: { userId: multi.id, gymId: a.trial.gymId,
      roleId: fixture.roleId, active: fixture.active } });
    try {
      const ambiguous = (await readRoster(a.owner.access_token)).find(row => row.id === multi.id);
      assert.equal(ambiguous.roleName, null);
      assert.equal(ambiguous.canManage, false);
      const visibleToManager = (await readRoster(manager.access_token)).some(row => row.id === multi.id);
      assert.equal(visibleToManager, fixture.managerStatus === 409);
      const before = await prisma.userRole.findMany({ where: { userId: multi.id }, orderBy: { id: 'asc' } });
      const auditsBefore = await prisma.auditLog.count({ where: { entityId: { in: [roleA.id, extra.id] } } });
      await mutateTeam(multi.id, 'status', { active: false }, a.owner.access_token, fixture.ownerStatus);
      await mutateTeam(multi.id, 'role', { roleName: 'TRAINER' }, manager.access_token, fixture.managerStatus);
      assert.deepEqual(await prisma.userRole.findMany({ where: { userId: multi.id }, orderBy: { id: 'asc' } }), before);
      assert.equal(await prisma.auditLog.count({ where: { entityId: { in: [roleA.id, extra.id] } } }), auditsBefore);
    } finally {
      // Only remove the explicitly inserted disposable ambiguity fixture.
      await prisma.userRole.delete({ where: { id: extra.id } });
    }
  }
  await mutateTeam(multi.id, 'status', { active: false }, a.owner.access_token, 200);
  await request('/auth/me', { token: multiA.access_token, expected: 401 });
  await request('/auth/me', { token: multiB.access_token, expected: 200 });
  assert.equal((await prisma.userRole.findUniqueOrThrow({ where: { id: studentRole.id } })).active, true);
  assert.equal((await prisma.userRole.findUniqueOrThrow({ where: { id: roleB.id } })).active, true);
  await mutateTeam(multi.id, 'status', { active: true }, a.owner.access_token, 200);
  assert.equal((await prisma.userRole.findUniqueOrThrow({ where: { id: roleA.id } })).active, true);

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
      email: `  ${studentEmail.toUpperCase()}  `,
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
  assert.equal(created.email, studentEmail);
  const student = await login(studentEmail, studentPassword);
  await request('/students', { token: student.access_token, expected: 403 });
  // A03-04: canonical identity and enrollment stay consistent under contention.
  const studentIdentity = await prisma.student.findUniqueOrThrow({where:{id:created.id}});
  await request('/students',{method:'POST',token:a.owner.access_token,expected:409,
    body:{name:'Duplicate',email:studentEmail.toUpperCase()}});
  const raceEmail = `student-race-${a.suffix}@example.com`;
  const raceEnrollments = await Promise.all([raceEmail,raceEmail.toUpperCase()].map(email=>
    request('/students',{method:'POST',token:b.owner.access_token,expected:[201,409],body:{name:'Concurrent student',email}})));
  assert.equal(raceEnrollments.filter(x=>x.status===201).length,1);
  assert.equal(raceEnrollments.filter(x=>x.status===409).length,1);
  const winner=raceEnrollments.find(x=>x.status===201).payload;
  const raceUser=await prisma.user.findUniqueOrThrow({where:{email:raceEmail}});
  assert.equal(await prisma.user.count({where:{email:{equals:raceEmail,mode:'insensitive'}}}),1);
  assert.equal(await prisma.student.count({where:{gymId:b.trial.gymId,userId:raceUser.id}}),1);
  assert.equal(await prisma.userRole.count({where:{gymId:b.trial.gymId,userId:raceUser.id}}),1);
  assert.equal(await prisma.session.count({where:{userId:raceUser.id,deviceName:'STUDENT_ONBOARDING',revokedAt:null}}),1);
  assert.equal(await prisma.auditLog.count({where:{action:'STUDENT_CREATED',entityId:winner.id}}),1);
  await request('/students',{method:'POST',token:a.owner.access_token,expected:409,
    body:{name:'Do not reset existing identity',email:raceEmail.toUpperCase()}});
  assert.equal(await prisma.student.count({where:{userId:raceUser.id}}),1);
  assert.equal(await prisma.session.count({where:{userId:raceUser.id,deviceName:'STUDENT_ONBOARDING',revokedAt:null}}),1);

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
  // A03-08: malformed credential enum and inactive students are rejected by HTTP.
  const countAssessment = () => prisma.assessment.count({where:{studentId:created.id}});
  const countWorkout = () => prisma.workout.count({where:{studentId:created.id}});
  const beforeAssessment = await countAssessment(), beforeWorkout = await countWorkout();
  const beforeCredential = await prisma.accessCredential.count({where:{studentId:created.id}});
  await request('/access/credentials',{method:'POST',token:reception.access_token,expected:400,
    body:{studentId:created.id,type:'INVALID'}});
  assert.equal(await prisma.accessCredential.count({where:{studentId:created.id}}),beforeCredential);
  const originalStudent = await prisma.student.findUniqueOrThrow({where:{id:created.id}});
  try {
    for(const status of ['INACTIVE','SUSPENDED','CANCELED']){
      await prisma.student.update({where:{id:created.id},data:{status}});
      await request(`/students/${created.id}/assessments`,{method:'POST',token:trainer.access_token,expected:400,body:{weight:70,height:180}});
      await request('/workouts',{method:'POST',token:trainer.access_token,expected:400,body:{studentId:created.id,sessions:[]}});
    }
  } finally {
    await prisma.student.update({where:{id:created.id},data:{status:originalStudent.status}});
  }
  assert.equal(await countAssessment(),beforeAssessment);
  assert.equal(await countWorkout(),beforeWorkout);
  await request(`/students/${created.id}/assessments`,{method:'POST',token:b.owner.access_token,expected:404,body:{weight:70,height:180}});
  await request('/workouts',{method:'POST',token:b.owner.access_token,expected:404,body:{studentId:created.id,sessions:[]}});

  // Actual PostgreSQL rollback: inject failure only in the audit delegate of
  // each real service. Neither schema nor business data is weakened.
  const rollbackSlug = 'atomic-gym-'+a.suffix;
  for(const [action,model,invoke] of [
    ['GYM_CREATED','gym',db=>new GymsService(db).create({name:'Atomic academy',slug:rollbackSlug},platformAdmin.user.id)],
    ['ASSESSMENT_CREATED','assessment',db=>new AssessmentsService(db).create({studentId:created.id,weight:70,height:180},trainer.user.id,a.trial.gymId)],
    ['WORKOUT_CREATED','workout',db=>new WorkoutsService(db).create({studentId:created.id,sessions:[{name:'Rollback session',exercises:[{exerciseId:exercise.id,sets:3,reps:'10'}]}]},a.trial.gymId,trainer.user.id)],
    ['ACCESS_CREDENTIAL_CREATED','accessCredential',db=>new AccessService(db).createCredential({studentId:created.id,type:'QR_CODE'},a.trial.gymId,reception.user.id)],
  ]){
    let entityId;
    const db={$transaction:(op,options)=>prisma.$transaction(tx=>op({
      gym:tx.gym, student:tx.student, assessment:tx.assessment, workout:tx.workout,
      exercise:tx.exercise, equipment:tx.equipment, equipmentCatalogItem:tx.equipmentCatalogItem,
      accessCredential:tx.accessCredential,
      auditLog:{create:async args=>{
        assert.equal(args.data.action,action);
        entityId=args.data.entityId;
        throw new Error('Injected audited creation failure');
      }},
    }),options)};
    await assert.rejects(()=>invoke(db),/Injected audited creation failure/);
    assert.ok(entityId);
    assert.equal(await prisma[model].count({where:{id:entityId}}),0);
    assert.equal(await prisma.auditLog.count({where:{action,entityId}}),0);
    if(model==='workout') assert.equal(await prisma.workoutSession.count({where:{workoutId:entityId}}),0);
  }
  assert.equal(await countAssessment(),beforeAssessment);
  assert.equal(await countWorkout(),beforeWorkout);
  assert.equal(await prisma.accessCredential.count({where:{studentId:created.id}}),beforeCredential);
  const gymRace = await Promise.all([1,2].map(()=>request('/gyms',{method:'POST',token:platformAdmin.access_token,
    expected:[201,409],body:{name:'Atomic academy',slug:rollbackSlug}})));
  assert.equal(gymRace.filter(x=>x.status===201).length,1);
  assert.equal(gymRace.filter(x=>x.status===409).length,1);
  const newGym=gymRace.find(x=>x.status===201).payload;
  assert.equal(await prisma.gym.count({where:{slug:rollbackSlug}}),1);
  assert.equal(await prisma.auditLog.count({where:{action:'GYM_CREATED',entityId:newGym.id,gymId:newGym.id}}),1);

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
  assert.equal(await prisma.auditLog.count({where:{action:'ASSESSMENT_CREATED',entityId:assessment.id,gymId:a.trial.gymId}}),1);
  assert.equal(await prisma.auditLog.count({where:{action:'WORKOUT_CREATED',entityId:workout.id,gymId:a.trial.gymId}}),1);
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
  // A03-03: reject inactive enrollments even when a valid slot is empty.
  const eligibilitySlot = (await request('/schedule-slots', {
    method: 'POST', token: a.owner.access_token, expected: 201,
    body: { weekday: slot.weekday, startTime: '13:00', endTime: '14:00', capacity: 1, active: true },
  })).payload;
  try {
    for (const status of ['INACTIVE', 'SUSPENDED', 'CANCELED']) {
      await prisma.student.update({ where: { id: capacityStudent.id }, data: { status } });
      const denied = await bookAt(capacityStudent.id, eligibilitySlot.id, civilDay, 400);
      assert.match(String(denied.payload?.message), /matrícula ativa/);
      assert.equal(await prisma.studentSchedule.count({ where: { slotId: eligibilitySlot.id } }), 0);
    }
  } finally {
    await prisma.student.update({ where: { id: capacityStudent.id }, data: { status: 'ACTIVE' } });
  }
  await bookAt(capacityStudent.id, eligibilitySlot.id, civilDay, 201);
  assert.equal(await prisma.studentSchedule.count({ where: { slotId: eligibilitySlot.id } }), 1);
  // Real migration verification, independent of the application query plan.
  const indexes = await prisma.$queryRawUnsafe("SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'StudentSchedule' AND indexname = 'StudentSchedule_slotId_date_idx'");
  assert.equal(indexes.length, 1);
  assert.match(indexes[0].indexdef, /\("slotId", date\)/);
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
  assert.equal(await prisma.auditLog.count({where:{action:'ACCESS_CREDENTIAL_CREATED',entityId:credential.credentialId,gymId:a.trial.gymId}}),1);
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

  // The real API must reject values the existing financial workspace rejects.
  for (const amount of [0, -1, 2147483648]) {
    await request('/financial/subscriptions', { method: 'POST', token: a.owner.access_token, expected: 400,
      body: { studentId: created.id, planName: 'Invalid amount', amount } });
    await request('/financial/charges', { method: 'POST', token: a.owner.access_token, expected: 400,
      body: { studentId: created.id, amount, dueDate: new Date().toISOString() } });
  }
  // Prove rollback of the business row on audit failure using PostgreSQL,
  // not just a mock that accepts a transaction callback.
  const failure = new Error('Disposable financial audit failure');
  const cases = [
    ['createAccount', { name: 'Rollback account ' + a.suffix, type: 'CASH', initialBalance: -100 }, 'financialAccount'],
    ['createSubscription', { studentId: created.id, planName: 'Rollback plan ' + a.suffix, amount: 100 }, 'subscription'],
    ['createCharge', { studentId: created.id, subscriptionId: plan.id, amount: 100, dueDate: new Date().toISOString() }, 'charge'],
  ];
  for (const [method, dto, model] of cases) {
    let attemptedId;
    const adapter = {
      $transaction: (operation, options) => prisma.$transaction(tx => operation({
        gym: tx.gym, student: tx.student, subscription: tx.subscription,
        financialAccount: tx.financialAccount, charge: tx.charge,
        auditLog: { create: async ({ data }) => { attemptedId = data.entityId; throw failure; } },
      }), options),
    };
    await assert.rejects(() => new FinancialService(adapter)[method](dto, a.trial.gymId, a.trial.userId),
      error => error === failure);
    assert.ok(attemptedId);
    assert.equal(await prisma[model].count({ where: { id: attemptedId } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { entityId: attemptedId } }), 0);
  }
  const terminal = await prisma.charge.create({ data: { gymId: a.trial.gymId, studentId: created.id,
    amount: 100, status: 'CANCELED' } });
  await request(`/financial/charges/${terminal.id}/pay`, { method: 'PATCH',
    token: a.owner.access_token, expected: 409, body: { accountId: account.id } });
  assert.equal((await prisma.charge.findUniqueOrThrow({ where: { id: terminal.id } })).status, 'CANCELED');
  assert.equal(await prisma.financialTransaction.count({ where: { gymId: a.trial.gymId,
    source: 'charge', sourceId: terminal.id } }), 0);
  assert.equal(await prisma.fiscalHandoff.count({ where: { chargeId: terminal.id } }), 0);

  // A03-05: the monthly total is a local calendar-month financial fact.
  // Fixtures are isolated, do not affect balances, and are removed afterwards.
  const dashboard = new DashboardService(prisma);
  const timezoneBefore = (await prisma.gym.findUniqueOrThrow({where:{id:a.trial.gymId}})).timezone;
  const fixtureSource = 'B6_MONTHLY_' + a.suffix;
  const addRevenue = (gymId, paidAt, amount, type='INCOME', status='PAID') =>
    prisma.financialTransaction.create({data:{gymId,paidAt:paidAt===null?null:new Date(paidAt),
      amount,type,status,description:'Disposable monthly revenue boundary',source:fixtureSource,sourceId:randomUUID()}});
  async function verifyMonth(zone, reference, start, end, repeatedMidnight = false) {
    await prisma.gym.update({where:{id:a.trial.gymId},data:{timezone:zone}});
    const now = new Date(reference);
    const baseline = await dashboard.monthlyRevenue(a.trial.gymId,now);
    const from = new Date(start).getTime(), until = new Date(end).getTime();
    try {
      await addRevenue(a.trial.gymId,from-1,1000);
      await addRevenue(a.trial.gymId,from,101);
      await addRevenue(a.trial.gymId,until-1,203);
      // Historical Havana fold: both distinct UTC instants labeled local 00:00 belong to the month.
      if (repeatedMidnight) await addRevenue(a.trial.gymId,from+3600000,509);
      await addRevenue(a.trial.gymId,until,2000);
      await addRevenue(a.trial.gymId,from+1,3000,'EXPENSE');
      await addRevenue(a.trial.gymId,from+1,4000,'INCOME','PENDING');
      await addRevenue(a.trial.gymId,null,5000);
      await addRevenue(b.trial.gymId,from+1,6000);
      const expectedDelta = repeatedMidnight ? 813 : 304;
      assert.equal(await dashboard.monthlyRevenue(a.trial.gymId,now),baseline+expectedDelta);
      // Independent reference: calendar month labels from Intl over the
      // database facts, not the SQL predicate used by the implementation.
      const fmt = new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit'});
      const facts=await prisma.financialTransaction.findMany({where:{gymId:a.trial.gymId,type:'INCOME',status:'PAID'},select:{paidAt:true,amount:true}});
      const expected=facts.filter(t=>t.paidAt&&fmt.format(t.paidAt)===fmt.format(now)).reduce((sum,t)=>sum+t.amount,0);
      assert.equal(expected,baseline+expectedDelta);
    } finally { await prisma.financialTransaction.deleteMany({where:{source:fixtureSource}}); }
  }
  try {
    await verifyMonth('America/Sao_Paulo','2026-12-01T02:59:59.999Z','2026-11-01T03:00:00Z','2026-12-01T03:00:00Z');
    await verifyMonth('Pacific/Kiritimati','2026-11-30T10:00:00Z','2026-11-30T10:00:00Z','2026-12-31T10:00:00Z');
    await verifyMonth('America/New_York','2026-03-15T12:00:00Z','2026-03-01T05:00:00Z','2026-04-01T04:00:00Z');
    // Use the observed 2020-11-01 fall-back, not a forecast of a future rule.
    // IANA tzdata 2026f (2026-10-27) canceled Cuba's 2026-11-01 fall-back:
    // https://www.iana.org/time-zones/releases/2026f
    // Both occurrences of local midnight are in November 2020; the month ends at UTC-5.
    await verifyMonth('America/Havana','2020-11-15T12:00:00Z','2020-11-01T04:00:00Z','2020-12-01T05:00:00Z',true);
    await prisma.gym.update({where:{id:a.trial.gymId},data:{timezone:'Invalid/Zone'}});
    await assert.rejects(()=>dashboard.monthlyRevenue(a.trial.gymId,new Date()),e=>e.getStatus()===503);
    await prisma.gym.update({where:{id:a.trial.gymId},data:{timezone:'America/Sao_Paulo'}});
    // Public HTTP summary with current local month, exact boundaries, owner
    // step-up and an employee that must not observe the financial projection.
    const localNow = new Date(Date.now()-3*3600000);
    const start=Date.UTC(localNow.getUTCFullYear(),localNow.getUTCMonth(),1,3);
    const end=Date.UTC(localNow.getUTCFullYear(),localNow.getUTCMonth()+1,1,3);
    const baseSummary=(await request('/dashboard/summary',{token:a.owner.access_token,expected:200})).payload;
    assert.equal(typeof baseSummary.revenue.thisMonth,'number');
    await addRevenue(a.trial.gymId,start-1,7000);
    await addRevenue(a.trial.gymId,start,307);
    await addRevenue(a.trial.gymId,end-1,409);
    await addRevenue(a.trial.gymId,end,8000);
    const summary=(await request('/dashboard/summary',{token:a.owner.access_token,expected:200})).payload;
    assert.equal(summary.revenue.thisMonth,baseSummary.revenue.thisMonth+716);
    const employee=(await request('/dashboard/summary',{token:reception.access_token,expected:200})).payload;
    assert.equal('revenue' in employee,false);
    assert.equal('charges' in employee,false);
  } finally {
    await prisma.financialTransaction.deleteMany({where:{source:fixtureSource}});
    await prisma.gym.update({where:{id:a.trial.gymId},data:{timezone:timezoneBefore}});
  }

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
  // Email underscores and percent signs are literal identity characters,
  // not PostgreSQL ILIKE wildcards. No neighboring account may be reused.
  const similarEmail = `student-literalx-${a.suffix}@example.com`;
  const literalEmail = `student-literal_-${a.suffix}@example.com`;
  const similar = (await request('/students',{method:'POST',token:b.owner.access_token,expected:201,
    body:{name:'Similar identity',email:similarEmail}})).payload;
  const literal = (await request('/students',{method:'POST',token:b.owner.access_token,expected:201,
    body:{name:'Literal identity',email:literalEmail}})).payload;
  assert.notEqual((await prisma.student.findUniqueOrThrow({where:{id:similar.id}})).userId,
    (await prisma.student.findUniqueOrThrow({where:{id:literal.id}})).userId);
  assert.equal(literal.email,literalEmail);
  await request('/students',{method:'POST',token:b.owner.access_token,expected:409,
    body:{name:'Literal duplicate',email:literalEmail.toUpperCase()}});
  const secondGymEnrollment = (await request('/students',{method:'POST',token:b.owner.access_token,expected:201,
    body:{name:'Existing identity',email:studentEmail.toUpperCase()}})).payload;
  assert.deepEqual(secondGymEnrollment.onboarding,{required:false});
  assert.equal((await prisma.student.findUniqueOrThrow({where:{id:secondGymEnrollment.id}})).userId,studentIdentity.userId);
  assert.equal(await prisma.user.count({where:{email:{equals:studentEmail,mode:'insensitive'}}}),1);

  // Exercise the historical inventory against real PostgreSQL in the existing
  // B6 gate. The fixture transaction is always rolled back; the deployed
  // inventory entry point itself executes in a read-only transaction.
  const report = await auditLegacyUniqueness(prisma);
  assert.equal(report.readOnly, true);
  assert.equal(report.counts.length, 5);
  const asMap = rows => Object.fromEntries(rows.map(row => [row.kind, row]));
  const rollback = new Error('Rollback disposable legacy collision fixtures');
  await assert.rejects(() => prisma.$transaction(async tx => {
    const before = asMap(await readLegacyUniqueness(tx));
    const upperIdentity = await tx.user.create({ data: { email: studentEmail.toUpperCase(),
      name: 'Disposable case-collision fixture', passwordHash: 'fixture-not-a-login', active: false } });
    assert.notEqual(upperIdentity.id, studentIdentity.userId);
    await tx.student.create({ data: { gymId: a.trial.gymId, userId: studentIdentity.userId } });
    await tx.userRole.create({ data: { userId: multi.id, gymId: a.trial.gymId,
      roleId: localRoles.RECEPTION, active: false } });
    await tx.studentSchedule.create({ data: { studentId: created.id, slotId: legacySlot.id,
      date: new Date(civilDay + 'T20:00:00Z'), status: 'CHECKED_IN' } });
    for (const status of ['CANCELED', 'NO_SHOW']) {
      await tx.studentSchedule.create({ data: { studentId: created.id, slotId: legacySlot.id,
        date: new Date(civilDay + 'T20:00:00Z'), status } });
    }
    const after = asMap(await readLegacyUniqueness(tx));
    for (const kind of ['identity_email','student_identity','role_assignment','team_ambiguity','active_booking']) {
      assert.equal(BigInt(after[kind].groups) - BigInt(before[kind].groups), 1n, kind);
      assert.equal(BigInt(after[kind].extraRows) - BigInt(before[kind].extraRows), 1n, kind);
    }
    throw rollback;
  }, { isolationLevel: 'RepeatableRead' }), error => error === rollback);
}, { timeout: 60000 });

test.after(async () => {
  await prisma.$disconnect();
});
