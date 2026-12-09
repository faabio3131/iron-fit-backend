import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';

const { UsersService } = await import('../dist/src/modules/users/users.service.js');
const { AuthSecurityService } = await import('../dist/src/modules/auth/auth-security.service.js');
const { decryptActionSecret, hashOpaqueToken } = await import('../dist/src/modules/auth/auth-security.js');

function ownerActor() {
  return {
    id: 'owner-1',
    roles: ['OWNER'],
    activeGymId: 'gym-1',
    gymId: 'gym-1',
    isSuperAdmin: false,
    scope: 'tenant',
  };
}

function teamActorLookup(role = 'OWNER') {
  return async ({ where }) => {
    assert.deepEqual(where, { id: 'owner-1' });
    return { active: true, userRoles: [{ gymId: 'gym-1', gym: { id: 'gym-1', name: 'Gym 1', active: true },
      role: { name: role, rolePermissions: [] } }] };
  };
}

function creationHarness({ failure = null, actorRole = 'OWNER', existing = false, blocked = false } = {}) {
  const committed = [], attempts = [], rateCalls = [];
  const config = { get: key => key === 'AUTH_ACTION_TOKEN_ENCRYPTION_KEY' ? fixtureKey : undefined };
  const fixtureKey = randomBytes(32).toString('hex');
  let transactionCount = 0;
  const prisma = {
    $transaction: async (operation, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      transactionCount++;
      const writes = [];
      attempts.push(writes);
      const write = (stage, value) => {
        if (failure === stage) throw new Error('Injected failure: ' + stage);
        writes.push({ stage, value });
        return value;
      };
      const tx = {
        user: {
          findUnique: async ({ where }) => {
            assert.deepEqual(where, { id: 'owner-1' });
            return {
              active: true,
              userRoles: [{ gymId: 'gym-1', gym: { id: 'gym-1', name: 'Gym 1', active: true },
                role: { name: actorRole, rolePermissions: [] } }],
            };
          },
          findFirst: async ({ where }) => {
            assert.equal(where.email.mode, 'insensitive');
            return existing ? { id: 'existing' } : null;
          },
          create: async ({ data, select }) => {
            assert.deepEqual(select, { id: true, email: true, name: true, active: true });
            assert.equal(data.email, data.email.toLowerCase());
            assert.ok(data.passwordHash);
            return write('user', { id: 'user-1', email: data.email, name: data.name, active: true });
          },
        },
        gym: { findFirst: async ({ where }) => {
          assert.deepEqual(where, { id: 'gym-1', active: true }); return { id: 'gym-1' };
        } },
        role: { findUnique: async ({ where }) => ({ id: 'role-manager', name: where.name }) },
        userRole: { create: async ({ data }) => write('membership', { id: 'membership-1', ...data }) },
        auditLog: { create: async ({ data }) => write(data.action, { id: data.action, ...data }) },
        authActionToken: {
          updateMany: async ({ where }) => { assert.equal(where.userId, 'user-1'); return { count: 0 }; },
          create: async ({ data }) => write('action', { id: 'action-1', ...data, deliveryStatus: 'PENDING' }),
        },
      };
      const value = await operation(tx);
      committed.push(...writes);
      return value;
    },
  };
  const security = new AuthSecurityService(prisma, config, {});
  security.assertRecoveryRequestAllowed = async email => {
    rateCalls.push(email);
    if (blocked) throw new Error('Recovery rate limit');
  };
  return { service: new UsersService(prisma, security), prisma, config, committed, attempts, rateCalls,
    transactionCount: () => transactionCount };
}

const inviteDto = { email: 'Manager@Example.com', name: 'Manager Invite', roleName: 'MANAGER' };
const createDto = { ...inviteDto, password: 'FixtureOnlyStrong123!' };

test('O5 invite commits user, membership, encrypted canonical action and all audits without exposing secrets', async () => {
  const h = creationHarness();
  const invited = await h.service.invite(inviteDto, ownerActor());
  assert.deepEqual(invited, {
    id: 'user-1', email: 'manager@example.com', name: 'Manager Invite',
    invitation: { accepted: true, delivery: 'PASSWORD_SETUP_EMAIL' },
  });
  assert.deepEqual(h.rateCalls, ['manager@example.com']);
  assert.equal(h.transactionCount(), 1);
  assert.deepEqual(h.committed.map(x => x.stage), [
    'user', 'USER_CREATED', 'membership', 'USER_ROLE_ASSIGNED',
    'action', 'AUTH_PASSWORD_RESET_REQUESTED', 'USER_INVITE_REQUESTED',
  ]);
  const entry = h.committed.find(x => x.stage === 'action').value;
  assert.equal(entry.kind, 'PASSWORD_RESET');
  assert.equal(entry.targetEmail, invited.email);
  assert.equal(entry.userId, invited.id);
  assert.equal(entry.deliveryStatus, 'PENDING');
  const raw = decryptActionSecret(h.config, entry.deliveryCiphertext);
  assert.equal(hashOpaqueToken(raw), entry.tokenHash);
  assert.ok(entry.expiresAt > new Date());
  const audit = h.committed.find(x => x.stage === 'USER_INVITE_REQUESTED').value;
  assert.equal(audit.gymId, 'gym-1');
  assert.equal(audit.next.actionId, entry.id);
  assert.equal(audit.next.deliveryStatus, 'PENDING');
  const publicEvidence = JSON.stringify({ invited, audit: h.committed.filter(x => x.stage.startsWith('USER_') || x.stage.startsWith('AUTH_')) });
  assert.ok(!publicEvidence.includes(raw));
  assert.ok(!publicEvidence.includes(entry.tokenHash));
  assert.ok(!publicEvidence.includes(entry.deliveryCiphertext));
});

test('O5 create uses the same atomic membership and audit path without generating a reset action', async () => {
  const h = creationHarness();
  const result = await h.service.create(createDto, ownerActor());
  assert.deepEqual(result, { id: 'user-1', email: 'manager@example.com', name: 'Manager Invite' });
  assert.deepEqual(h.committed.map(x => x.stage), ['user', 'USER_CREATED', 'membership', 'USER_ROLE_ASSIGNED']);
  assert.deepEqual(h.rateCalls, []);
});

test('O5 any membership, action or audit failure rolls back the entire team invitation', async () => {
  for (const failure of ['user', 'USER_CREATED', 'membership', 'USER_ROLE_ASSIGNED',
    'action', 'AUTH_PASSWORD_RESET_REQUESTED', 'USER_INVITE_REQUESTED']) {
    const h = creationHarness({ failure });
    await assert.rejects(() => h.service.invite(inviteDto, ownerActor()), /Injected failure/);
    assert.equal(h.transactionCount(), 1);
    assert.deepEqual(h.committed, []);
  }
  const h = creationHarness({ failure: 'USER_ROLE_ASSIGNED' });
  await assert.rejects(() => h.service.create(createDto, ownerActor()), /Injected failure/);
  assert.deepEqual(h.committed, []);
});

test('O5 failed rate limit, tenant escalation, missing role and duplicate email create no identity', async () => {
  const blocked = creationHarness({ blocked: true });
  await assert.rejects(() => blocked.service.invite(inviteDto, ownerActor()), /Recovery rate limit/);
  assert.equal(blocked.transactionCount(), 0);
  const denied = creationHarness();
  await assert.rejects(() => denied.service.invite({ ...inviteDto, gymId: 'gym-other' }, ownerActor()), e => e.getStatus() === 403);
  await assert.rejects(() => denied.service.create({ ...createDto, roleName: undefined }, ownerActor()), e => e.getStatus() === 400);
  assert.deepEqual(denied.rateCalls, []);
  assert.equal(denied.transactionCount(), 0);
  const duplicate = creationHarness({ existing: true });
  await assert.rejects(() => duplicate.service.invite(inviteDto, ownerActor()), e => e.getStatus() === 409);
  assert.deepEqual(duplicate.committed, []);
});

test('O5 revalidates current actor authority inside transaction and rejects a demoted owner', async () => {
  const h = creationHarness({ actorRole: 'TRAINER' });
  await assert.rejects(() => h.service.invite(inviteDto, ownerActor()), e => e.getStatus() === 403);
  assert.deepEqual(h.committed, []);
});

test('O5 retries serialization conflicts within the complete transaction, without repeating recovery rate consumption', async () => {
  const h = creationHarness();
  const original = h.prisma.$transaction;
  let calls = 0;
  const conflict = code => new Prisma.PrismaClientKnownRequestError(code, { code, clientVersion: '6.19.3' });
  h.prisma.$transaction = async (...args) => {
    if (++calls === 1) throw conflict('P2034');
    return original(...args);
  };
  assert.equal((await h.service.invite(inviteDto, ownerActor())).invitation.accepted, true);
  assert.equal(calls, 2);
  assert.equal(h.rateCalls.length, 1);
  assert.equal(h.committed.filter(x => x.stage === 'user').length, 1);
  const exhausted = creationHarness();
  let retryCount = 0;
  exhausted.prisma.$transaction = async () => { retryCount++; throw conflict('P2034'); };
  await assert.rejects(() => exhausted.service.invite(inviteDto, ownerActor()), e => e.getStatus() === 409);
  assert.equal(retryCount, 3);
  assert.equal(exhausted.rateCalls.length, 1);
  const collision = creationHarness();
  collision.prisma.$transaction = async () => { throw conflict('P2002'); };
  await assert.rejects(() => collision.service.create(createDto, ownerActor()), e => e.getStatus() === 409);
  assert.deepEqual(collision.committed, []);
});

test('O5 tenant membership disable revokes only the active tenant session', async () => {
  const updates = [];
  const revoked = [];
  const prisma = {
    user: { findUnique: teamActorLookup() },
    userRole: {
      findMany: async () => [{
        id: 'membership-1',
        userId: 'manager-1',
        roleId: 'role-manager',
        active: true,
        role: { id: 'role-manager', name: 'MANAGER' },
        user: { id: 'manager-1' },
      }],
      update: async ({ data }) => {
        updates.push(data);
        return { id: 'membership-1', ...data };
      },
    },
    session: {
      updateMany: async ({ where, data }) => {
        revoked.push({ where, data });
        return { count: 1 };
      },
    },
    auditLog: {
      create: async ({ data }) => ({ id: 'audit-2', ...data }),
    },
    $transaction: async (operation, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return operation(prisma);
    },
  };
  const service = new UsersService(prisma, { requestPasswordReset: async () => ({ accepted: true }) });

  const result = await service.updateMembershipStatus('manager-1', false, ownerActor());

  assert.equal(result.active, false);
  assert.deepEqual(updates, [{ active: false }]);
  assert.equal(revoked.length, 1);
  assert.equal(revoked[0].where.userId, 'manager-1');
  assert.match(revoked[0].where.deviceName, /gym-1/);
});

test('O5 team read model exposes role, membership status and effective role permissions', async () => {
  let query = null;
  const prisma = {
    $transaction: async (operation, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return operation(prisma);
    },
    user: {
      findUnique: teamActorLookup(),
      findMany: async (args) => {
        query = args;
        return [{
          id: 'trainer-1',
          email: 'trainer@example.com',
          name: 'Trainer',
          phone: null,
          active: true,
          createdAt: new Date('2026-09-30T00:00:00Z'),
          userRoles: [{
            gymId: 'gym-1',
            active: true,
            role: {
              name: 'TRAINER',
              rolePermissions: [
                { permission: { name: 'workouts.read' } },
                { permission: { name: 'assessments.write' } },
              ],
            },
          }],
        }];
      },
    },
  };
  const service = new UsersService(prisma, { requestPasswordReset: async () => ({ accepted: true }) });

  const rows = await service.findAll(ownerActor());

  assert.equal(query.where.userRoles.some.gymId, 'gym-1');
  assert.deepEqual(rows[0].permissions, ['workouts.read', 'assessments.write']);
  assert.equal(rows[0].roleName, 'TRAINER');
  assert.equal(rows[0].membershipActive, true);
  assert.equal(rows[0].canManage, true);
});

test('O5 OWNER cannot change or disable another OWNER membership', async () => {
  const prisma = {
    $transaction: async (operation) => operation(prisma),
    user: { findUnique: teamActorLookup() },
    userRole: {
      findMany: async () => [{
        id: 'membership-owner-2',
        userId: 'owner-2',
        roleId: 'role-owner',
        active: true,
        role: { id: 'role-owner', name: 'OWNER' },
        user: { id: 'owner-2' },
      }],
    },
  };
  const service = new UsersService(prisma, { requestPasswordReset: async () => ({ accepted: true }) });

  await assert.rejects(
    () => service.updateMembershipStatus('owner-2', false, ownerActor()),
    /Membro fora da sua autoridade de gestao/,
  );
});

test('A03-07 roster preserves local student plus staff, blocks ambiguous staff and never inherits other tenant permissions', async () => {
  const entry = (id, gymId, name, active, permissions) => ({
    id, gymId, active, role: { name, rolePermissions: permissions.map(name => ({ permission: { name } })) },
  });
  const trainer = entry('trainer', 'gym-1', 'TRAINER', true, ['workouts.read']);
  const student = entry('student', 'gym-1', 'STUDENT', true, ['student.read']);
  const otherGym = entry('other', 'gym-2', 'OWNER', true, ['financial.write']);
  const manager = entry('manager', 'gym-1', 'MANAGER', false, ['staff.write']);
  const person = (id, assignments, active = true) => ({
    id, name: id, email: id + '@example.com', phone: null, active, createdAt: new Date(), userRoles: assignments,
  });
  let actorRole = 'OWNER';
  const prisma = {
    $transaction: async (operation, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return operation(prisma);
    },
    user: {
      findUnique: (args) => teamActorLookup(actorRole)(args),
      findMany: async ({ select }) => {
        assert.deepEqual(select.userRoles.where, { gymId: 'gym-1' });
        return [
          person('legitimate', [student, trainer, otherGym]),
          person('ambiguous', [trainer, manager, otherGym]),
          person('inactive', [trainer], false),
          person('protected', [trainer, entry('owner', 'gym-1', 'OWNER', false, ['owner.write'])]),
        ];
      },
    },
  };
  const service = new UsersService(prisma, {});
  const roster = await service.findAll(ownerActor());
  const legitimate = roster.find(row => row.id === 'legitimate');
  assert.equal(legitimate.roleName, 'TRAINER');
  assert.equal(legitimate.canManage, true);
  assert.deepEqual(new Set(legitimate.permissions), new Set(['student.read', 'workouts.read']));
  const ambiguous = roster.find(row => row.id === 'ambiguous');
  assert.equal(ambiguous.roleName, null);
  assert.equal(ambiguous.canManage, false);
  assert.deepEqual(ambiguous.permissions, ['workouts.read']);
  assert.deepEqual(roster.find(row => row.id === 'inactive').permissions, []);
  assert.equal(roster.find(row => row.id === 'protected').canManage, false);
  actorRole = 'MANAGER';
  const managerRoster = await service.findAll({ ...ownerActor(), roles: ['MANAGER'] });
  assert.deepEqual(managerRoster.map(row => row.id), ['legitimate', 'inactive']);
});

test('A03-07 global roster has no tenant authority or merged permissions across academies', async () => {
  const globalActor = { id: 'admin-1', scope: 'global', roles: ['SUPER_ADMIN'], isSuperAdmin: true,
    activeGymId: null, gymId: null };
  const prisma = {
    $transaction: async (operation) => operation(prisma),
    user: {
      findUnique: async () => ({ active: true, userRoles: [{
        gymId: null, gym: null, role: { name: 'SUPER_ADMIN', rolePermissions: [] },
      }] }),
      findMany: async ({ where, select }) => {
        assert.equal(where, undefined);
        assert.equal(select.userRoles.where, undefined);
        return [{
          id: 'multi', email: 'multi@example.com', name: 'Multi', phone: null, active: true, createdAt: new Date(),
          userRoles: ['gym-1', 'gym-2'].map((gymId, i) => ({
            gymId, active: true, role: { name: i ? 'OWNER' : 'TRAINER',
              rolePermissions: [{ permission: { name: gymId + '.read' } }] },
          })),
        }];
      },
    },
  };
  const [row] = await new UsersService(prisma, {}).findAll(globalActor);
  assert.equal(row.roleName, null);
  assert.equal(row.canManage, false);
  assert.deepEqual(row.permissions, []);
});
