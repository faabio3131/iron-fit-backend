import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);

function requiredItems() {
  const { MASTER_REQUIRED_LAUNCH_ITEMS } = require(
    '../dist/src/modules/commercial-launch/commercial-launch.constants.js',
  );
  return MASTER_REQUIRED_LAUNCH_ITEMS;
}

function matrixItems(decisions = {}) {
  return requiredItems().map((required) => ({
    id: 'item-' + required.itemKey,
    matrixId: 'matrix-a',
    itemKey: required.itemKey,
    kind: required.kind,
    decision:
      decisions[required.itemKey] ??
      required.requiredDecision ??
      'OUT',
    featureKey: required.expectedFeatureKey ?? null,
    rationale:
      (decisions[required.itemKey] ?? required.requiredDecision) === 'LAUNCH'
        ? null
        : 'Not part of the approved launch scope',
    blockerOwner: null,
    evidenceRequirement: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
}

function basePolicy(overrides = {}) {
  return {
    id: 'policy-a',
    matrixId: 'matrix-a',
    trialEnabled: false,
    trialPlanVersionId: null,
    trialDays: null,
    invoiceDueDays: 3,
    dunningGraceDays: 5,
    upgradePolicy: 'FM_COMMAND_CAKTO_FULL_UPGRADE_AT_RENEWAL',
    downgradePolicy: 'NOT_AVAILABLE_V1',
    cancellationPolicy: 'IMMEDIATE_OR_PERIOD_END',
    refundPolicy: 'SUPER_ADMIN_MANUAL',
    fiscalMode: 'OUT',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function basePrice() {
  return {
    id: 'price-a',
    priceCode: 'price-a',
    planVersionId: 'plan-version-a',
    currency: 'BRL',
    amountMinor: 10000,
    interval: 'MONTHLY',
    active: true,
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    effectiveUntil: null,
    planVersion: {
      id: 'plan-version-a',
      version: 1,
      status: 'PUBLISHED',
      productPlan: {
        id: 'plan-a',
        code: 'PLAN_A',
      },
    },
  };
}

function baseMatrix(overrides = {}) {
  return {
    id: 'matrix-a',
    version: 1,
    name: 'IRON V1 Launch',
    status: 'DRAFT',
    snapshotHash: null,
    createdByUserId: 'admin-a',
    approvedByUserId: null,
    approvedAt: null,
    retiredAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    items: matrixItems(),
    offerings: [
      {
        id: 'offering-a',
        matrixId: 'matrix-a',
        planVersionId: 'plan-version-a',
        priceId: 'price-a',
        createdAt: new Date(),
      },
    ],
    policy: basePolicy(),
    ...overrides,
  };
}

function fakeService(overrides = {}) {
  const { CommercialLaunchService } = require(
    '../dist/src/modules/commercial-launch/commercial-launch.service.js',
  );
  const matrix = overrides.matrix ?? baseMatrix();
  const price = overrides.price ?? basePrice();
  const tx = {
    commercialLaunchMatrix: {
      findUnique: async () => matrix,
      updateMany: async () => ({ count: 1 }),
      findUniqueOrThrow: async () => ({
        ...matrix,
        status: 'APPROVED',
        snapshotHash: 'a'.repeat(64),
        approvedByUserId: 'admin-a',
        approvedAt: new Date(),
      }),
      ...(overrides.commercialLaunchMatrix ?? {}),
    },
    saasPlanPrice: {
      findMany: async () => [price],
      findUnique: async () => price,
      ...(overrides.saasPlanPrice ?? {}),
    },
    productPlanEntitlement: {
      findMany: async ({ where }) => {
        if (where.featureKey === 'content.external_youtube') {
          return [{
            kind: 'FEATURE',
            featureEnabled: true,
            limitValue: null,
            policyValues: null,
          }];
        }
        return [];
      },
      ...(overrides.productPlanEntitlement ?? {}),
    },
    productPlanVersion: {
      findUnique: async () => null,
      ...(overrides.productPlanVersion ?? {}),
    },
    commercialLaunchItem: overrides.commercialLaunchItem ?? {},
    commercialLaunchOffering: overrides.commercialLaunchOffering ?? {},
    commercialLaunchPolicy: overrides.commercialLaunchPolicy ?? {},
  };
  const prisma = {
    ...tx,
    $transaction: async (fn) => fn(tx),
  };
  return {
    service: new CommercialLaunchService(
      prisma,
      overrides.audit ?? { record: async () => ({}) },
      overrides.auth ?? { assertStepUp: async () => ({}) },
      overrides.capabilities ?? {
        requireActive: async () => ({ key: 'content.external_youtube' }),
      },
    ),
    tx,
  };
}

test('B Launch Matrix requires mandatory launch surfaces but leaves optional decisions human-controlled', () => {
  const items = requiredItems();
  const byKey = new Map(items.map((item) => [item.itemKey, item]));

  for (const key of [
    'surface.core',
    'surface.web',
    'service.email',
    'service.billing',
    'content.external_youtube',
  ]) {
    assert.equal(byKey.get(key)?.requiredDecision, 'LAUNCH');
  }

  for (const key of [
    'mobile.android',
    'mobile.ios',
    'ai.workout_generation',
    'ai.content_recommendation',
    'creator.iron_managed',
    'creator.tenant_private',
    'provider.wellhub',
    'provider.totalpass',
    'channel.meta',
    'channel.google',
  ]) {
    assert.equal(byKey.get(key)?.requiredDecision, undefined);
  }

  assert.equal(
    byKey.get('provider.wellhub')?.expectedFeatureKey,
    'aggregator.wellhub',
  );
  assert.equal(
    byKey.get('creator.tenant_private')?.expectedFeatureKey,
    'content.tenant_private',
  );
});

test('B Launch Matrix keeps Meta as one umbrella launch decision for its product ecosystem', () => {
  const byKey = new Map(requiredItems().map((item) => [item.itemKey, item]));
  assert.equal(byKey.get('channel.meta')?.kind, 'CHANNEL');
  assert.equal(byKey.get('channel.meta')?.requiredDecision, undefined);
  for (const duplicateKey of [
    'channel.facebook',
    'channel.instagram',
    'channel.whatsapp',
  ]) {
    assert.equal(byKey.has(duplicateKey), false);
  }
});

test('B Launch Matrix approval fails when a required human decision is missing', async () => {
  const matrix = baseMatrix({
    items: matrixItems({ 'mobile.android': 'UNDECIDED' }),
  });
  const { service } = fakeService({ matrix });

  await assert.rejects(
    service.approve('matrix-a', 'admin-a', {
      currentPassword: 'Strong-Pass-2026!',
      confirmation: 'APPROVE_LAUNCH_MATRIX',
    }),
    /Decisão humana pendente: mobile\.android/,
  );
});

test('B Launch Matrix approval rejects OUT capability still granted by a launch offering', async () => {
  const matrix = baseMatrix();
  const { service } = fakeService({
    matrix,
    productPlanEntitlement: {
      findMany: async ({ where }) => {
        if (
          where.featureKey === 'content.external_youtube' ||
          where.featureKey === 'aggregator.wellhub'
        ) {
          return [{
            kind: 'FEATURE',
            featureEnabled: true,
            limitValue: null,
            policyValues: null,
          }];
        }
        return [];
      },
    },
  });

  await assert.rejects(
    service.approve('matrix-a', 'admin-a', {
      currentPassword: 'Strong-Pass-2026!',
      confirmation: 'APPROVE_LAUNCH_MATRIX',
    }),
    /provider\.wellhub não e LAUNCH, mas capability continua concedida/,
  );
});

test('B Launch Matrix approval requires step-up before any commercial promotion', async () => {
  let matrixReads = 0;
  const { service } = fakeService({
    auth: {
      assertStepUp: async () => {
        throw new Error('STEP_UP_REQUIRED');
      },
    },
    commercialLaunchMatrix: {
      findUnique: async () => {
        matrixReads += 1;
        return baseMatrix();
      },
    },
  });

  await assert.rejects(
    service.approve('matrix-a', 'admin-a', {
      currentPassword: 'bad',
      confirmation: 'APPROVE_LAUNCH_MATRIX',
    }),
    /STEP_UP_REQUIRED/,
  );
  assert.equal(matrixReads, 0);
});

test('B Launch Matrix approved matrices are immutable', async () => {
  const approved = baseMatrix({ status: 'APPROVED' });
  const { service } = fakeService({
    matrix: approved,
    commercialLaunchItem: {
      findUnique: async () => null,
      upsert: async () => {
        throw new Error('MUST_NOT_WRITE');
      },
    },
  });

  await assert.rejects(
    service.upsertItem('matrix-a', {
      itemKey: 'channel.meta',
      kind: 'CHANNEL',
      decision: 'OUT',
      rationale: 'Explicitly outside launch scope',
    }, 'admin-a'),
    /imutável/,
  );
});

test('B Launch Matrix policy refuses ambiguous trial shape', async () => {
  const { service } = fakeService();
  await assert.rejects(
    service.setPolicy(
      'matrix-a',
      {
        trialEnabled: true,
        invoiceDueDays: 3,
        dunningGraceDays: 5,
        upgradePolicy: 'FM_COMMAND_CAKTO_FULL_UPGRADE_AT_RENEWAL',
        downgradePolicy: 'NOT_AVAILABLE_V1',
        cancellationPolicy: 'IMMEDIATE_OR_PERIOD_END',
        refundPolicy: 'SUPER_ADMIN_MANUAL',
        fiscalMode: 'OUT',
      },
      'admin-a',
    ),
    /Trial habilitado exige/,
  );
});

test('B launch governance is SUPER_ADMIN-only and contains no tenant/package-name authority', async () => {
  const controller = await readFile(
    'src/modules/commercial-launch/commercial-launch.controller.ts',
    'utf8',
  );
  const constants = await readFile(
    'src/modules/commercial-launch/commercial-launch.constants.ts',
    'utf8',
  );
  const dto = await readFile(
    'src/modules/commercial-launch/dto/commercial-launch.dto.ts',
    'utf8',
  );

  assert.match(controller, /@Roles\('SUPER_ADMIN'\)/);
  assert.match(controller, /APPROVE_LAUNCH_MATRIX|approve/);
  assert.doesNotMatch(dto, /gymId|tenantId/);
  assert.doesNotMatch(constants, /['\"](?:START|BASIC|PRO|PREMIUM|ENTERPRISE)['\"]/);
});

test('B launch migration enforces one approved matrix and immutable approval shape', async () => {
  const migration = await readFile(
    'prisma/migrations/20260927214500_commercial_launch_matrix_authority/migration.sql',
    'utf8',
  );
  assert.match(migration, /CommercialLaunchMatrix_one_approved/);
  assert.match(migration, /WHERE "status" = 'APPROVED'/);
  assert.match(migration, /CommercialLaunchMatrix_approval_shape/);
  assert.match(migration, /snapshotHash/);
  assert.match(migration, /CommercialLaunchPolicy_trial_shape/);
});


test('B Launch Matrix complete snapshot can be approved with deterministic 64-hex freeze hash', async () => {
  const matrix = baseMatrix();
  let approvedData;
  const { service } = fakeService({
    matrix,
    commercialLaunchMatrix: {
      findUnique: async () => matrix,
      updateMany: async ({ data }) => {
        if (data.status === 'APPROVED') approvedData = data;
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({
        ...matrix,
        ...approvedData,
        status: 'APPROVED',
      }),
    },
  });

  const result = await service.approve('matrix-a', 'admin-a', {
    currentPassword: 'Strong-Pass-2026!',
    confirmation: 'APPROVE_LAUNCH_MATRIX',
  });

  assert.equal(result.status, 'APPROVED');
  assert.match(result.snapshotHash, /^[a-f0-9]{64}$/);
  assert.equal(result.approvedByUserId, 'admin-a');
  assert.ok(result.approvedAt instanceof Date);
});


test('rule #317 refuses a legacy change policy even for direct service callers', async () => {
  const { service } = fakeService();
  await assert.rejects(service.setPolicy('matrix-a',basePolicy({upgradePolicy:'IMMEDIATE_PRORATED'}),'admin-a'), /regra #317/);
  const legacy = fakeService({matrix:baseMatrix({policy:basePolicy({downgradePolicy:'NEXT_PERIOD_NO_IMMEDIATE_REFUND'})})});
  await assert.rejects(legacy.service.validateDraft('matrix-a'), /regra #317/);
});
test('trial policy rejects a published version with active commercial pricing', async () => {
  const { service } = fakeService({productPlanVersion:{findUnique:async()=>({status:'PUBLISHED'})}});
  await assert.rejects(service.setPolicy('matrix-a',basePolicy({trialEnabled:true,trialPlanVersionId:'paid-version',trialDays:30}),'admin-a'), /preço ativo/);
});
test('approval rejects a paid offering as trial', async () => {
  const matrix=baseMatrix({policy:basePolicy({trialEnabled:true,trialPlanVersionId:'plan-version-a',trialDays:30})});
  const {service}=fakeService({matrix});
  await assert.rejects(service.validateDraft('matrix-a'), /versão comercial do offering/);
});
test('approval rejects a capability excluded from launch but enabled by the trial', async () => {
  const matrix=baseMatrix({policy:basePolicy({trialEnabled:true,trialPlanVersionId:'trial-version-a',trialDays:30})});
  const {service}=fakeService({matrix,
    productPlanVersion:{findUnique:async()=>({status:'PUBLISHED'})},
    saasPlanPrice:{findMany:async({where})=>where.planVersionId==='trial-version-a'?[]:[basePrice()]},
    productPlanEntitlement:{findMany:async({where})=>(
      where.featureKey==='content.external_youtube' ||
      (where.featureKey==='aggregator.wellhub' && where.planVersionId==='trial-version-a')
    )?[{kind:'FEATURE',featureEnabled:true}]:[]},
  });
  await assert.rejects(service.validateDraft('matrix-a'), /provider\.wellhub não e LAUNCH/);
});


test('historical approved policy keeps its exact snapshot hash but exposes canonical #317 authority separately', async () => {
  const matrix=baseMatrix({status:'APPROVED',policy:basePolicy({
    upgradePolicy:'IMMEDIATE_PRORATED',downgradePolicy:'NEXT_PERIOD_NO_IMMEDIATE_REFUND'
  })});
  const {service,tx}=fakeService({matrix});
  tx.commercialLaunchMatrix.findFirst=async()=>matrix;
  const expanded=await service.expandedSnapshot(matrix.id);
  matrix.snapshotHash=service.hashSnapshot(expanded.snapshot);
  const before=matrix.snapshotHash;
  const current=await service.currentApproved();
  assert.equal(current.snapshotHash,before);
  assert.equal(current.policy.upgradePolicy,'IMMEDIATE_PRORATED');
  assert.equal(current.snapshotChangePolicyCurrent,false);
  assert.equal(current.commercialChangeAuthority.billingAuthority,'FM_COMMAND');
  assert.equal(current.commercialChangeAuthority.renewalWindowDays,5);
  assert.equal(current.commercialChangeAuthority.chargeFullPrice,true);
  assert.equal(matrix.snapshotHash,before);
});
