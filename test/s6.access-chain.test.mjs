import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { AccessService } = require('../dist/src/modules/access/access.service.js');
const { Prisma } = require('@prisma/client');

const hash = (value) => createHash('sha256').update(value).digest('hex');

function basePrisma(overrides = {}) {
  let eventSeq = 0;
  let auditSeq = 0;
  const db = {
    accessDevice: {
      findUnique: async () => null,
      findFirst: async () => null,
      update: async () => ({}),
      ...overrides.accessDevice,
    },
    accessScanNonce: {
      deleteMany: async () => ({ count: 0 }),
      createMany: async () => ({ count: 1 }),
      ...overrides.accessScanNonce,
    },
    accessCredential: {
      findFirst: async () => null,
      create: async () => ({}),
      ...overrides.accessCredential,
    },
    accessEvent: {
      create: async (args) => ({ id: `event-${++eventSeq}`, ...args.data }),
      ...overrides.accessEvent,
    },
    auditLog: {
      create: async (args) => ({ id: `audit-${++auditSeq}`, ...args.data }),
      ...overrides.auditLog,
    },
    student: {
      findFirst: async () => null,
      ...overrides.student,
    },
    gym: { findUnique: async () => ({ active: true }), ...overrides.gym },
    subscription: { findFirst: async () => ({ id: 'membership-a' }), ...overrides.subscription },
    charge: { findFirst: async () => null, ...overrides.charge },
  };
  return { ...db, $transaction: async (operation, options) => {
    assert.equal(options.isolationLevel, 'Serializable');
    return operation(db);
  } };
}

test('S6 schema persists per-device token hash and unique replay nonce', async () => {
  const schema = await readFile('prisma/schema.prisma', 'utf8');
  assert.equal(schema.includes('deviceTokenHash String?'), true);
  assert.equal(schema.includes('model AccessScanNonce'), true);
  assert.equal(schema.includes('@@unique([deviceId, nonce])'), true);
});

test('scan DTO requires device identity, secret, nonce and timestamp', async () => {
  const source = await readFile('src/modules/access/dto/scan.dto.ts', 'utf8');
  for (const field of ['deviceId: string', 'deviceToken: string', 'nonce: string', 'timestamp: number']) {
    assert.equal(source.includes(field), true, `missing ${field}`);
  }
});

test('inactive access device is denied without unauthenticated writes before credential evaluation', async () => {
  let credentialReads = 0;
  const prisma = basePrisma({
    accessDevice: {
      findUnique: async () => ({
        id: 'device-a',
        gymId: 'gym-a',
        active: false,
        deviceTokenHash: hash('device-secret'),
      }),
    },
    accessCredential: {
      findFirst: async () => {
        credentialReads += 1;
        return null;
      },
    },
  });

  const service = new AccessService(prisma);
  const result = await service.scan({
    qrToken: 'qr-token',
    deviceId: 'device-a',
    deviceToken: 'device-secret',
    nonce: 'nonce-1234567890123456',
    timestamp: Date.now(),
  });

  assert.equal(result.allowed, false);
  assert.equal(result.denialReason, 'Autenticação do dispositivo inválida');
  assert.equal(result.eventId, null);
  assert.equal(credentialReads, 0);
});

test('invalid device token is denied without an unauthenticated audit write', async () => {
  const prisma = basePrisma({
    accessDevice: {
      findUnique: async () => ({
        id: 'device-a',
        gymId: 'gym-a',
        active: true,
        deviceTokenHash: hash('correct-secret'),
      }),
    },
  });

  const service = new AccessService(prisma);
  const result = await service.scan({
    qrToken: 'qr-token',
    deviceId: 'device-a',
    deviceToken: 'wrong-secret',
    nonce: 'nonce-1234567890123456',
    timestamp: Date.now(),
  });

  assert.equal(result.allowed, false);
  assert.equal(result.denialReason, 'Autenticação do dispositivo inválida');
  assert.equal(result.eventId, null);
});

test('credential from Gym B cannot leak identity into Gym A event or response', async () => {
  let recordedEventData;
  const prisma = basePrisma({
    accessDevice: {
      findUnique: async () => ({
        id: 'device-a',
        gymId: 'gym-a',
        active: true,
        deviceTokenHash: hash('device-secret'),
      }),
    },
    accessCredential: {
      findFirst: async ({ where }) => {
        assert.deepEqual(where.student, { gymId: 'gym-a' });
        // Deliberately emulate inconsistent data to test defense in depth.
        return {
        id: 'credential-b',
        studentId: 'student-b',
        active: true,
        expiresAt: null,
        student: {
          id: 'student-b',
          gymId: 'gym-b',
          status: 'ACTIVE',
          user: { name: 'Aluno B' },
        },
      }; },
    },
    accessEvent: {
      create: async (args) => {
        recordedEventData = args.data;
        return { id: 'event-1', ...args.data };
      },
    },
  });

  const service = new AccessService(prisma);
  const result = await service.scan({
    qrToken: 'qr-token',
    deviceId: 'device-a',
    deviceToken: 'device-secret',
    nonce: 'nonce-1234567890123456',
    timestamp: Date.now(),
  });

  assert.equal(result.allowed, false);
  assert.equal(result.denialReason, 'Credencial inválida');
  assert.equal(result.eventId, 'event-1');
  assert.equal(result.student, null);
  assert.equal(recordedEventData.studentId, null);
  assert.equal(JSON.stringify(result).includes('student-b'), false);
  assert.equal(JSON.stringify(result).includes('Aluno B'), false);
});

function scanInput() {
  return { qrToken: 'qr-token', deviceId: 'device-a', deviceToken: 'device-secret',
    nonce: 'nonce-1234567890123456', timestamp: Date.now() };
}

function eligibleFixture(extra = {}) {
  const events = [], audits = [], reads = [];
  const credential = { studentId: 'student-a', active: true, expiresAt: null,
    student: { id: 'student-a', gymId: 'gym-a', status: 'ACTIVE', user: { name: 'Aluno A' } } };
  const prisma = basePrisma({
    accessDevice: { findUnique: async () => ({ id: 'device-a', gymId: 'gym-a', active: true, deviceTokenHash: hash('device-secret') }) },
    accessCredential: { findFirst: async ({ where, select }) => {
      assert.deepEqual(where.student, { gymId: 'gym-a' });
      assert.deepEqual(select.student.select.user.select, { name: true });
      return credential;
    } },
    gym: { findUnique: async ({ where }) => { assert.equal(where.id, 'gym-a'); reads.push('gym'); return { active: true }; } },
    subscription: { findFirst: async ({ where }) => {
      assert.equal(where.gymId, 'gym-a'); assert.equal(where.studentId, 'student-a');
      assert.deepEqual(where.status.in, ['ACTIVE', 'TRIALING']);
      reads.push('subscription'); return { id: 'membership-a' };
    } },
    charge: { findFirst: async ({ where }) => {
      assert.equal(where.gymId, 'gym-a'); assert.equal(where.studentId, 'student-a');
      assert.deepEqual(where.status.in, ['PENDING', 'PROCESSING']);
      reads.push('charge'); return null;
    } },
    accessEvent: { create: async ({ data }) => { events.push(data); return { id: 'event-a', ...data }; } },
    auditLog: { create: async ({ data }) => { audits.push(data); return { id: 'audit-a' }; } },
    ...extra,
  });
  return { prisma, service: new AccessService(prisma), events, audits, reads, credential };
}

test('eligible QR uses canonical membership and commits matching event and audit', async () => {
  const h = eligibleFixture();
  const result = await h.service.scan(scanInput());
  assert.equal(result.allowed, true);
  assert.deepEqual(result.student, { id: 'student-a', name: 'Aluno A' });
  assert.deepEqual(h.reads, ['gym', 'subscription', 'charge']);
  assert.equal(h.events.length, 1); assert.equal(h.audits.length, 1);
  assert.equal(h.events[0].allowed, true);
  assert.equal(h.audits[0].entityId, result.eventId);
  assert.equal(h.audits[0].next.allowed, true);
});

test('QR denies inactive gym, ineligible membership and overdue charges with matching audits', async () => {
  for (const [overrides, reason] of [
    [{ gym: { findUnique: async () => ({ active: false }) } }, 'Academia inativa'],
    [{ subscription: { findFirst: async () => null } }, 'Plano do aluno não elegível'],
    [{ charge: { findFirst: async () => ({ id: 'overdue' }) } }, 'Mensalidade vencida: procure a recepção'],
  ]) {
    const h = eligibleFixture(overrides);
    const result = await h.service.scan(scanInput());
    assert.equal(result.allowed, false); assert.equal(result.student, null);
    assert.equal(result.denialReason, reason);
    assert.equal(h.events[0].gymId, 'gym-a');
    assert.equal(h.events[0].allowed, false);
    assert.equal(h.events[0].denialReason, reason);
    assert.equal(h.audits[0].entityId, result.eventId);
    assert.equal(h.audits[0].next.denialReason, reason);
  }
});

test('QR rejects revoked, expired and inactive enrollment before financial lookup', async () => {
  for (const [change, reason] of [
    [c => { c.active = false; }, 'Credencial inativa'],
    [c => { c.expiresAt = new Date(0); }, 'Credencial expirada'],
    [c => { c.student.status = 'INACTIVE'; }, 'Matrícula inativa'],
  ]) {
    const h = eligibleFixture();
    change(h.credential);
    const result = await h.service.scan(scanInput());
    assert.equal(result.allowed, false);
    assert.equal(result.denialReason, reason);
    assert.equal(result.student, null);
    assert.deepEqual(h.reads, []);
  }
});

test('duplicate nonce uses conflict-safe reservation and is audited without reading credential', async () => {
  const h = eligibleFixture({
    accessScanNonce: { createMany: async ({ data, skipDuplicates }) => {
      assert.equal(skipDuplicates, true); assert.equal(data[0].deviceId, 'device-a');
      assert.equal(data[0].nonce, scanInput().nonce);
      return { count: 0 };
    } },
    accessCredential: { findFirst: async () => { assert.fail('credential lookup on replay'); } },
  });
  const result = await h.service.scan(scanInput());
  assert.equal(result.allowed, false); assert.equal(result.denialReason, 'Replay detectado');
  assert.equal(h.events[0].allowed, false);
  assert.equal(h.audits[0].next.denialReason, 'Replay detectado');
});

test('audit failure propagates and transaction does not commit nonce or decision', async () => {
  const h = eligibleFixture();
  const committed = [], pending = [];
  h.prisma.$transaction = async (operation, options) => {
    assert.equal(options.isolationLevel, 'Serializable');
    const tx = { ...h.prisma,
      accessScanNonce: { deleteMany: async () => ({ count: 0 }), createMany: async () => { pending.push('nonce'); return { count: 1 }; } },
      accessEvent: { create: async ({ data }) => { pending.push(data); return { id: 'uncommitted' }; } },
      auditLog: { create: async () => { throw new Error('audit unavailable'); } },
    };
    const result = await operation(tx);
    committed.push(...pending);
    return result;
  };
  await assert.rejects(() => h.service.scan(scanInput()), /audit unavailable/);
  assert.equal(pending.length, 2);
  assert.deepEqual(committed, []);
});

test('serialization conflict retries a fresh decision; exhausted conflicts fail closed', async () => {
  const h = eligibleFixture();
  const original = h.prisma.$transaction;
  const conflict = () => new Prisma.PrismaClientKnownRequestError('serialization conflict', { code: 'P2034', clientVersion: '6.19.3' });
  let attempts = 0;
  h.prisma.$transaction = async (...args) => {
    if (++attempts === 1) throw conflict();
    return original(...args);
  };
  assert.equal((await h.service.scan(scanInput())).allowed, true);
  assert.equal(attempts, 2);
  assert.equal(h.events.length, 1);
  h.prisma.$transaction = async () => { attempts++; throw conflict(); };
  await assert.rejects(() => h.service.scan(scanInput()), e => e.getStatus() === 409);
  assert.equal(attempts, 5);
  assert.equal(h.events.length, 1);
});

test('unknown, inactive and wrong-token devices are indistinguishable and never start a write transaction',async()=>{
  for(const device of [null,{active:false,deviceTokenHash:hash('device-secret')},{active:true,deviceTokenHash:hash('wrong')}]) {
    const service=new AccessService({
      accessDevice:{findUnique:async()=>device},
      $transaction:async()=>{throw new Error('unauthenticated transaction')},
    });
    assert.deepEqual(await service.scan(scanInput()),{allowed:false,denialReason:'Autenticação do dispositivo inválida',eventId:null,student:null});
  }
});
