import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const source = (path) => readFile(path, 'utf8');

test('B launch runtime authority is persisted and approval is fail-closed', async () => {
  const service = await source(
    'src/modules/commercial-launch/commercial-launch.service.ts',
  );
  const schema = await source('prisma/commercial-launch.prisma');

  for (const model of [
    'CommercialLaunchMatrix',
    'CommercialLaunchItem',
    'CommercialLaunchOffering',
    'CommercialLaunchPolicy',
  ]) {
    assert.match(schema, new RegExp('model ' + model));
  }

  assert.match(service, /CommercialLaunchMatrixStatus\.APPROVED/);
  assert.match(service, /snapshotHash/);
  assert.match(service, /Launch Matrix possui item UNDECIDED/);
  assert.match(service, /Política comercial\/fiscal do launch ainda incompleta/);
  assert.match(service, /Launch exige ao menos um offering/);
  assert.match(service, /this\.authSecurity\.assertStepUp/);
});

test('B trial runtime consumes exact APPROVED launch policy instead of env plan/day authority', async () => {
  const trial = await source(
    'src/modules/commercial/commercial-trial.service.ts',
  );
  const env = await source('.env.example');
  const workflow = await source('.github/workflows/iron-s0-quality.yml');
  const seed = await source('scripts/b6-e2e-seed.mjs');

  assert.match(trial, /this\.launch\.currentApproved\(\)/);
  assert.match(trial, /policy\.trialPlanVersionId/);
  assert.match(trial, /policy\.trialDays/);
  assert.match(trial, /productPlanVersion\.findUnique/);
  assert.match(trial, /ProductPlanVersionStatus\.PUBLISHED/);
  assert.doesNotMatch(trial, /IRON_FIT_TRIAL_PLAN_CODE/);
  assert.doesNotMatch(trial, /IRON_FIT_TRIAL_DAYS/);
  assert.doesNotMatch(env, /IRON_FIT_TRIAL_PLAN_CODE=/);
  assert.doesNotMatch(env, /IRON_FIT_TRIAL_DAYS=/);
  assert.doesNotMatch(workflow, /IRON_FIT_TRIAL_PLAN_CODE:/);
  assert.doesNotMatch(workflow, /IRON_FIT_TRIAL_DAYS:/);
  assert.match(seed, /commercialLaunchMatrix/);
  assert.match(seed, /snapshotHash/);
});

test('B existing trials remain identifiable after future Launch Matrix version changes', async () => {
  const trial = await source(
    'src/modules/commercial/commercial-trial.service.ts',
  );
  const syncStart = trial.indexOf('async synchronizeTrial');
  const syncEnd = trial.indexOf('private async completedSteps', syncStart);
  const sync = trial.slice(syncStart, syncEnd);

  assert.match(sync, /commercialTrialProvisioning\.findFirst/);
  assert.match(sync, /subscriptionId: subscription\.id/);
  assert.doesNotMatch(sync, /trialPlanVersionId/);
  assert.doesNotMatch(sync, /productPlan\.code ===/);
});

test('B billing due and dunning grace consume APPROVED matrix policy, not deploy-time env', async () => {
  const billing = await source(
    'src/modules/saas-billing/saas-billing.service.ts',
  );
  const env = await source('.env.example');
  const workflow = await source('.github/workflows/iron-s0-quality.yml');

  assert.match(billing, /this\.launch\.currentApproved\(\)/);
  assert.match(billing, /commercialPolicy\.invoiceDueDays/);
  assert.match(billing, /commercialPolicy\.dunningGraceDays/);
  assert.doesNotMatch(billing, /SAAS_BILLING_INVOICE_DUE_DAYS/);
  assert.doesNotMatch(billing, /SAAS_BILLING_DUNNING_GRACE_DAYS/);
  assert.doesNotMatch(env, /SAAS_BILLING_INVOICE_DUE_DAYS=/);
  assert.doesNotMatch(env, /SAAS_BILLING_DUNNING_GRACE_DAYS=/);
  assert.doesNotMatch(workflow, /SAAS_BILLING_INVOICE_DUE_DAYS:/);
  assert.doesNotMatch(workflow, /SAAS_BILLING_DUNNING_GRACE_DAYS:/);
});

test('B provider sandbox safety remains runtime-only and is not mistaken for launch policy', async () => {
  const billing = await source(
    'src/modules/saas-billing/saas-billing.service.ts',
  );
  const sandbox = await source(
    'src/modules/saas-billing/adapters/internal-sandbox-billing.adapter.ts',
  );

  assert.match(billing, /SAAS_BILLING_PROVIDER/);
  assert.match(sandbox, /SAAS_BILLING_SANDBOX_ENABLED/);
  assert.match(sandbox, /NODE_ENV/);
  assert.match(sandbox, /legacyIronSubscriptionMutationEnabled/);
  const { InternalSandboxBillingAdapter } = require('../dist/src/modules/saas-billing/adapters/internal-sandbox-billing.adapter.js');
  const fixture = {
    NODE_ENV: 'development', IRON_RUNTIME_ENV: 'DEV',
    DATABASE_URL: 'postgresql://fixture@127.0.0.1/iron_ci',
    SAAS_BILLING_SANDBOX_ENABLED: 'true', SAAS_BILLING_SANDBOX_SECRET: 'synthetic-fixture-'.repeat(3),
  };
  const adapter = env => new InternalSandboxBillingAdapter({get: key => env[key]});
  assert.doesNotThrow(() => adapter(fixture).assertAvailable());
  for (const patch of [
    {NODE_ENV:'production'}, {IRON_RUNTIME_ENV:'PROD'},
    {DATABASE_URL:'postgresql://fixture@db.invalid/iron_ci'},
    {DATABASE_URL:'postgresql://fixture@127.0.0.1/iron_live'},
    {SAAS_BILLING_SANDBOX_ENABLED:'false'},
  ]) assert.throws(() => adapter({...fixture,...patch}).assertAvailable(), /proibido neste ambiente/);
});
