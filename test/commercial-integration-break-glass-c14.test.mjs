import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);

function connection(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    scope: 'TENANT',
    gymId: 'gym-a',
    providerCode: 'provider-a',
    environment: 'HOMOLOG',
    authModel: 'API_KEY',
    status: 'ACTIVE',
    capabilities: ['payments.charge'],
    publicConfiguration: { merchantId: 'public' },
    secretReference: 'isv_' + 'A'.repeat(43),
    secretVersion: 2,
    secretRotatedAt: new Date(),
    secretExpiresAt: null,
    secretRevokedAt: null,
    ...overrides,
  };
}

function grant(overrides = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    integrationConnectionId: connection().id,
    operation: 'PROVIDER_VERIFY',
    reason: 'Incident response requires provider verification',
    requestedTtlSeconds: 120,
    requestedByUserId: 'admin-a',
    approvedByUserId: null,
    status: 'REQUESTED',
    approvedAt: null,
    expiresAt: null,
    executionStartedAt: null,
    consumedAt: null,
    failedAt: null,
    revokedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

test('C14 break-glass requires MFA-enabled administrator even after password step-up', async () => {
  const { IntegrationBreakGlassService } = require(
    '../dist/src/modules/integrations/integration-break-glass.service.js',
  );
  let dbTouched = false;
  const service = new IntegrationBreakGlassService(
    {
      integrationBreakGlassGrant: {
        updateMany: async () => {
          dbTouched = true;
          return { count: 0 };
        },
      },
    },
    { assertStepUp: async () => ({ mfaEnabled: false }) },
    { current: () => 'HOMOLOG' },
    {},
    { record: async () => ({}) },
    {},
  );

  await assert.rejects(
    service.request('admin-a', {
      currentPassword: 'Strong-Pass-2026!',
      connectionId: connection().id,
      operation: 'PROVIDER_VERIFY',
      reason: 'Incident response requires provider verification',
      ttlSeconds: 120,
    }),
    /MFA habilitado/,
  );
  assert.equal(dbTouched, false);
});

test('C14 requester cannot approve own break-glass request', async () => {
  const { IntegrationBreakGlassService } = require(
    '../dist/src/modules/integrations/integration-break-glass.service.js',
  );
  const service = new IntegrationBreakGlassService(
    {
      integrationBreakGlassGrant: {
        updateMany: async () => ({ count: 0 }),
      },
      $transaction: async (fn) => fn({
        integrationBreakGlassGrant: { findUnique: async () => grant() },
      }),
    },
    { assertStepUp: async () => ({ mfaEnabled: true }) },
    { current: () => 'HOMOLOG' },
    {},
    { record: async () => ({}) },
    {},
  );

  await assert.rejects(
    service.approve(grant().id, 'admin-a', {
      currentPassword: 'Strong-Pass-2026!',
      mfaCode: '123456',
      confirmation: 'APPROVE_BREAK_GLASS',
    }),
    /não pode aprovar o próprio/,
  );
});

test('C14 distinct approver receives short TTL bounded by requested value', async () => {
  const { IntegrationBreakGlassService } = require(
    '../dist/src/modules/integrations/integration-break-glass.service.js',
  );
  const requested = grant({ requestedTtlSeconds: 120 });
  let approvedData;
  const prisma = {
    integrationBreakGlassGrant: {
      updateMany: async ({ data }) => {
        if (data.status === 'EXPIRED') return { count: 0 };
        approvedData = data;
        return { count: 1 };
      },
      findUnique: async () => requested,
      findUniqueOrThrow: async () => ({
        ...requested,
        ...approvedData,
      }),
    },
    integrationConnection: {
      findFirst: async () => connection(),
    },
  };
  prisma.$transaction = async (fn) => fn(prisma);
  const service = new IntegrationBreakGlassService(
    prisma,
    { assertStepUp: async () => ({ mfaEnabled: true }) },
    { current: () => 'HOMOLOG' },
    {},
    { record: async (_input, tx) => assert.equal(tx, prisma) },
    {},
  );

  const before = Date.now();
  const result = await service.approve(requested.id, 'admin-b', {
    currentPassword: 'Strong-Pass-2026!',
    mfaCode: '123456',
    confirmation: 'APPROVE_BREAK_GLASS',
  });

  assert.equal(result.approvedByUserId, 'admin-b');
  assert.equal(result.status, 'APPROVED');
  assert.ok(result.expiresAt.getTime() - before >= 119000);
  assert.ok(result.expiresAt.getTime() - before <= 121000);
});

test('C14 execute is server-side, one-time and exposes secret only to registered provider probe', async () => {
  const { IntegrationBreakGlassService } = require(
    '../dist/src/modules/integrations/integration-break-glass.service.js',
  );

  const approved = grant({
    status: 'APPROVED',
    approvedByUserId: 'admin-b',
    approvedAt: new Date(),
    expiresAt: new Date(Date.now() + 120000),
  });
  const conn = connection();
  let probeSecret;
  const grantTransitions = [];
  const rootPrisma = {
    integrationBreakGlassGrant: {
      updateMany: async ({ data }) => {
        if (data.status === 'EXPIRED') return { count: 0 };
        if (data.status) grantTransitions.push(data.status);
        return { count: 1 };
      },
      findUnique: async () => approved,
      findFirst: async () => ({id: approved.id}),
    },
    integrationConnection: {
      findFirst: async () => conn,
      updateMany: async () => ({ count: 1 }),
    },
    $transaction: async (fn) => fn({
      integrationBreakGlassGrant: {
        updateMany: async ({ data }) => {
          grantTransitions.push(data.status);
          return { count: 1 };
        },
      },
      integrationConnection: {
        updateMany: async () => ({ count: 1 }),
      },
    }),
  };

  const service = new IntegrationBreakGlassService(
    rootPrisma,
    { assertStepUp: async () => ({ mfaEnabled: true }) },
    { current: () => 'HOMOLOG' },
    {
      require: () => ({
        verify: async ({ secret }) => {
          probeSecret = secret.reveal();
        },
      }),
    },
    { record: async () => ({}) },
    {
      getSecret: async () => ({
        value: 'physical-provider-secret',
        version: 2,
        expiresAt: null,
      }),
    },
  );

  const result = await service.execute(approved.id, 'admin-a', {
    currentPassword: 'Strong-Pass-2026!',
    mfaCode: '123456',
    confirmation: 'EXECUTE_BREAK_GLASS',
  });

  assert.equal(probeSecret, 'physical-provider-secret');
  assert.deepEqual(grantTransitions, ['EXECUTING', 'CONSUMED']);
  assert.equal(result.status, 'CONSUMED');
  assert.equal(result.executed, true);
  assert.equal(JSON.stringify(result).includes('physical-provider-secret'), false);
  assert.equal(JSON.stringify(result).includes('isv_'), false);
});

test('C14 provider failure makes grant terminal FAILED instead of reusable', async () => {
  const { IntegrationBreakGlassService } = require(
    '../dist/src/modules/integrations/integration-break-glass.service.js',
  );
  const approved = grant({
    status: 'APPROVED',
    approvedByUserId: 'admin-b',
    expiresAt: new Date(Date.now() + 120000),
  });
  const transitions = [];
  const prisma = {
    integrationBreakGlassGrant: {
      updateMany: async ({ data }) => {
        if (data.status === 'EXPIRED') return { count: 0 };
        if (data.status) transitions.push(data.status);
        return { count: 1 };
      },
      findUnique: async () => approved,
      findFirst: async () => ({id: approved.id}),
    },
    integrationConnection: {
      findFirst: async () => connection(),
      updateMany: async () => ({ count: 1 }),
    },
  };
  prisma.$transaction = async fn => fn(prisma);
  const service = new IntegrationBreakGlassService(
    prisma,
    { assertStepUp: async () => ({ mfaEnabled: true }) },
    { current: () => 'HOMOLOG' },
    {
      require: () => ({
        verify: async () => {
          throw new Error('provider offline');
        },
      }),
    },
    { record: async () => ({}) },
    {
      getSecret: async () => ({
        value: 'physical-provider-secret',
        version: 2,
        expiresAt: null,
      }),
    },
  );

  await assert.rejects(
    service.execute(approved.id, 'admin-a', {
      currentPassword: 'Strong-Pass-2026!',
      mfaCode: '123456',
      confirmation: 'EXECUTE_BREAK_GLASS',
    }),
    /provider offline/,
  );

  assert.deepEqual(transitions, ['EXECUTING', 'FAILED']);
});

test('C14 rejects likely secret material in human justification', async () => {
  const { IntegrationBreakGlassService } = require(
    '../dist/src/modules/integrations/integration-break-glass.service.js',
  );
  let connectionRead = false;
  const service = new IntegrationBreakGlassService(
    {
      integrationBreakGlassGrant: {
        updateMany: async () => ({ count: 0 }),
      },
      integrationConnection: {
        findFirst: async () => {
          connectionRead = true;
          return connection();
        },
      },
    },
    { assertStepUp: async () => ({ mfaEnabled: true }) },
    { current: () => 'HOMOLOG' },
    {},
    { record: async () => ({}) },
    {},
  );

  await assert.rejects(
    service.request('admin-a', {
      currentPassword: 'Strong-Pass-2026!',
      mfaCode: '123456',
      connectionId: connection().id,
      operation: 'PROVIDER_VERIFY',
      reason: 'Incident requires token=super-secret-value for diagnosis',
      ttlSeconds: 120,
    }),
    /não pode conter credenciais/,
  );
  assert.equal(connectionRead, false);
});

test('C14 approved grants expire and no controller exposes secret reveal/read', async () => {
  const controller = await readFile(
    'src/modules/integrations/integration-break-glass.controller.ts',
    'utf8',
  );
  const schema = await readFile('prisma/integration-secrets.prisma', 'utf8');
  const migration = await readFile(
    'prisma/migrations/20260927203500_c14_governed_break_glass/migration.sql',
    'utf8',
  );

  assert.match(controller, /@Roles\('SUPER_ADMIN'\)/);
  assert.match(controller, /:id\/approve/);
  assert.match(controller, /:id\/execute/);
  assert.match(controller, /:id\/revoke/);
  assert.doesNotMatch(controller, /reveal|secretReference|plaintext|getSecret/i);

  const start = schema.indexOf('model IntegrationBreakGlassGrant');
  const block = schema.slice(start);
  assert.doesNotMatch(block, /secretReference|secretValue|apiKey|accessToken/);
  assert.match(block, /requestedTtlSeconds/);
  assert.match(migration, /BETWEEN 60 AND 900/);
  assert.match(migration, /approvedByUserId.*requestedByUserId/s);
});

test('C14 code has no generic arbitrary break-glass operation executor', async () => {
  const service = await readFile(
    'src/modules/integrations/integration-break-glass.service.ts',
    'utf8',
  );
  const dto = await readFile(
    'src/modules/integrations/dto/integration-break-glass.dto.ts',
    'utf8',
  );

  assert.match(dto, /PROVIDER_VERIFY/);
  assert.doesNotMatch(dto, /COMMAND|SHELL|RAW_SECRET|READ_SECRET/);
  assert.match(service, /IntegrationBreakGlassOperation\.PROVIDER_VERIFY/);
  assert.doesNotMatch(service, /eval\(|exec\(|spawn\(/);
});

test('C01 C14 revocation DTO accepts authenticated step-up fields and rejects missing/unknown fields', async () => {
  const { ValidationPipe } = require('@nestjs/common');
  const { IntegrationBreakGlassRevokeDto } = require('../dist/src/modules/integrations/dto/integration-break-glass.dto.js');
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const metadata = { type: 'body', metatype: IntegrationBreakGlassRevokeDto };
  const dto = { currentPassword: 'ci-password-only', mfaCode: '123456', reason: 'Emergency revoke test' };
  const valid = await pipe.transform(dto, metadata);
  assert.equal(valid.currentPassword, dto.currentPassword);
  assert.equal(valid.mfaCode, dto.mfaCode);
  await assert.rejects(pipe.transform({ reason: dto.reason }, metadata));
  await assert.rejects(pipe.transform({ ...dto, secretReference: 'unexpected' }, metadata));
});

test('C01 C14 revokes approved grant even with disabled/expired secret, scoped and atomic with audit', async () => {
  const { IntegrationBreakGlassService } = require('../dist/src/modules/integrations/integration-break-glass.service.js');
  const conn = connection({ status: 'DISABLED', secretRevokedAt: new Date(), secretReference: null,
    secretExpiresAt: new Date(0) });
  let committed = grant({ status: 'APPROVED', approvedByUserId: 'admin-b', expiresAt: new Date(Date.now() + 120000) });
  let auditFails = true, scoped = true, auditCount = 0, stepUpAllowed = true;
  const prisma = {
    integrationBreakGlassGrant: { updateMany: async ({ where }) => {
      assert.equal(where.connection.environment, 'HOMOLOG');
      return { count: 0 };
    } },
    integrationConnection: { findFirst: async () => { throw Error('revocation must not resolve eligible secret'); } },
    $transaction: async (fn) => {
      let staged = { ...committed };
      const tx = {
        integrationBreakGlassGrant: {
          findFirst: async ({ where }) => {
            assert.equal(where.id, committed.id);
            assert.equal(where.connection.environment, 'HOMOLOG');
            return scoped ? { ...staged, connection: conn } : null;
          },
          updateMany: async ({ where, data }) => {
            assert.equal(where.connection.environment, 'HOMOLOG');
            assert.equal(where.id, committed.id);
            if (!where.status.in.includes(staged.status)) return { count: 0 };
            staged = { ...staged, ...data };
            return { count: 1 };
          },
          findUniqueOrThrow: async () => staged,
        },
      };
      activeTx = tx;
      const result = await fn(tx);
      committed = staged;
      return result;
    },
  };
  let activeTx;
  const service = new IntegrationBreakGlassService(prisma, {
    assertStepUp: async () => {
      if (!stepUpAllowed) throw Error('step-up denied');
      return { mfaEnabled: true };
    },
  }, { current: () => 'HOMOLOG' }, {}, { record: async (input, tx) => {
    assert.equal(tx, activeTx);
    assert.equal(input.action, 'INTEGRATION_BREAK_GLASS_REVOKED');
    assert.equal(input.gymId, conn.gymId);
    if (auditFails) throw Error('audit unavailable');
    auditCount++;
  } }, { getSecret: async () => { throw Error('never read secret for revocation'); } });
  const dto = { currentPassword: 'ci-password-only', mfaCode: '123456', reason: 'Emergency revocation' };
  await assert.rejects(service.revoke(committed.id, 'admin-b', dto), /audit unavailable/);
  assert.equal(committed.status, 'APPROVED');
  auditFails = false;
  stepUpAllowed = false;
  await assert.rejects(service.revoke(committed.id, 'admin-b', dto), /step-up denied/);
  stepUpAllowed = true;
  scoped = false;
  await assert.rejects(service.revoke(committed.id, 'admin-b', dto), /inexistente/);
  scoped = true;
  const result = await service.revoke(committed.id, 'admin-b', dto);
  assert.equal(result.status, 'REVOKED');
  assert.equal(committed.status, 'REVOKED');
  assert.equal(auditCount, 1);
  await assert.rejects(service.revoke(committed.id, 'admin-b', dto), /não pode mais ser revogado/);
  assert.equal(auditCount, 1);
  assert.equal(JSON.stringify(result).includes('secretReference'), false);
});

test('BD-006-F8 expired EXECUTING grant is retired and never executes again',async()=>{
  const {IntegrationBreakGlassService}=require('../dist/src/modules/integrations/integration-break-glass.service.js');
  let state=grant({status:'EXECUTING',approvedByUserId:'admin-b',expiresAt:new Date(Date.now()-1000),executionStartedAt:new Date(Date.now()-60000)});
  let calls=0;
  const db={integrationBreakGlassGrant:{
    updateMany:async({where,data})=>{
      assert.equal(where.connection.environment,'HOMOLOG');
      assert.ok(where.status.in.includes('EXECUTING'));
      if(state.expiresAt<=where.expiresAt.lte)state={...state,...data};
      return {count:1};
    },findUnique:async()=>state,
  }};
  const service=new IntegrationBreakGlassService(db,{assertStepUp:async()=>({mfaEnabled:true})},{current:()=> 'HOMOLOG'},
    {require:()=>{calls++;throw Error('must not probe')}},{},{getSecret:async()=>{calls++;throw Error('must not read')}});
  await assert.rejects(service.execute(state.id,'admin-a',{}),/expirou/);
  assert.equal(state.status,'EXPIRED');
  assert.equal(calls,0);
});
test('BD-006-F8 revoke wins after claim and prevents a new provider call',async()=>{
  const {IntegrationBreakGlassService}=require('../dist/src/modules/integrations/integration-break-glass.service.js');
  const approved=grant({status:'APPROVED',approvedByUserId:'admin-b',expiresAt:new Date(Date.now()+120000)});
  let calls=0;
  const db={integrationBreakGlassGrant:{
    updateMany:async({data})=>({count:data.status==='EXECUTING'?1:0}),
    findUnique:async()=>approved,findFirst:async()=>null,
  },integrationConnection:{findFirst:async()=>connection()}};
  db.$transaction=async fn=>fn(db);
  const service=new IntegrationBreakGlassService(db,{assertStepUp:async()=>({mfaEnabled:true})},{current:()=> 'HOMOLOG'},
    {require:()=>{calls++;throw Error('must not probe')}},{},{getSecret:async()=>({value:'fixture',version:2,expiresAt:null})});
  await assert.rejects(service.execute(approved.id,'admin-a',{}),/expirou ou foi revogado/);
  assert.equal(calls,0);
});

test('C14 audit failure emits only a sanitized operational signal and preserves the provider failure', async () => {
  const { IntegrationBreakGlassService } = require('../dist/src/modules/integrations/integration-break-glass.service.js');
  const approved = grant({status:'APPROVED',approvedByUserId:'admin-b',expiresAt:new Date(Date.now()+120000)});
  const warnings=[];
  let providerCalls=0, failedAuditCalls=0;
  const original=new Error('fixture provider failure');
  const prisma={
    integrationBreakGlassGrant:{
      updateMany:async({data})=>({count:data.status==='EXPIRED'?0:1}),
      findUnique:async()=>approved,findFirst:async()=>({id:approved.id}),
    },
    integrationConnection:{findFirst:async()=>connection(),updateMany:async()=>({count:1})},
  };
  prisma.$transaction=async fn=>fn(prisma);
  const service=new IntegrationBreakGlassService(prisma,
    {assertStepUp:async()=>({mfaEnabled:true})},{current:()=> 'HOMOLOG'},
    {require:()=>({verify:async()=>{providerCalls++;throw original;}})},
    {record:async event=>{if(event.action==='INTEGRATION_BREAK_GLASS_FAILED'){failedAuditCalls++;throw new Error('fixture sensitive diagnostic');}return {};}},
    {getSecret:async()=>({value:'fixture-only',version:2,expiresAt:null})});
  service.logger={warn:message=>warnings.push(message)};
  await assert.rejects(service.execute(approved.id,'admin-a',{currentPassword:'fixture-password',mfaCode:'123456',confirmation:'EXECUTE_BREAK_GLASS'}),error=>error===original);
  assert.equal(providerCalls,1);
  assert.equal(failedAuditCalls,1);
  assert.deepEqual(warnings,['INTEGRATION_BREAK_GLASS_FAILURE_AUDIT_UNAVAILABLE; recovery required']);
});
