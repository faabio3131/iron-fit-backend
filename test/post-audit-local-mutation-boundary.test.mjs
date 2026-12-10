import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
const require = createRequire(import.meta.url);
const { disposableIronSandbox, legacyIronSubscriptionMutationEnabled, requireDemoSeedCredentials } =
  require('../dist/src/config/disposable-sandbox.js');
const { TenantProductSubscriptionLifecycleController } =
  require('../dist/src/modules/product-entitlements/tenant-product-subscription-lifecycle.controller.js');
const { TenantProductEntitlementsController } =
  require('../dist/src/modules/product-entitlements/tenant-product-entitlements.controller.js');
const sandbox = { NODE_ENV: 'test', IRON_RUNTIME_ENV: 'HOMOLOG',
  DATABASE_URL: 'postgresql://localhost/iron_ci', SAAS_BILLING_SANDBOX_ENABLED: 'true' };
test('local subscription mutation and demo seed cannot be enabled outside isolated test database', () => {
  assert.equal(legacyIronSubscriptionMutationEnabled(sandbox), true);
  const credentials = { IRON_ALLOW_DEMO_SEED: 'true',
    IRON_DEMO_ADMIN_PASSWORD: randomBytes(24).toString('base64url'),
    IRON_DEMO_STUDENT_PASSWORD: randomBytes(24).toString('base64url') };
  assert.doesNotThrow(() => requireDemoSeedCredentials({ ...sandbox, ...credentials }));
  for (const patch of [{ NODE_ENV: 'production' }, { IRON_RUNTIME_ENV: 'PROD' },
    { DATABASE_URL: 'postgresql://localhost/iron' },
    { DATABASE_URL: 'postgresql://remote.example.invalid/iron_ci' },
    { DATABASE_URL: 'postgresql://localhost/iron_ci?host=remote.example.invalid' }]) {
    assert.equal(disposableIronSandbox({ ...sandbox, ...patch }), false);
    assert.equal(legacyIronSubscriptionMutationEnabled({ ...sandbox, ...patch }), false);
    assert.throws(() => requireDemoSeedCredentials({ ...sandbox, ...credentials, ...patch }), /disposable/);
  }
  assert.throws(() => requireDemoSeedCredentials({ ...sandbox, IRON_ALLOW_DEMO_SEED: 'true' }), /passwords/);
});
test('direct subscription endpoints refuse a production mutation before service invocation', () => {
  const previous = Object.fromEntries(Object.keys(sandbox).map(k => [k, process.env[k]]));
  try {
    Object.assign(process.env, sandbox, { NODE_ENV: 'production', IRON_RUNTIME_ENV: 'PROD' });
    const lifecycle = new TenantProductSubscriptionLifecycleController({ transition: () => assert.fail('local transition') });
    const tenant = new TenantProductEntitlementsController({ assignInitialSubscription: () => assert.fail('local assignment') });
    assert.throws(() => lifecycle.transition({}, { id: 'admin' }), e => e.getStatus() === 403);
    assert.throws(() => tenant.assignInitialSubscription({}, { id: 'admin' }), e => e.getStatus() === 403);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
