import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FiscalBridgeDispatchService } = require(
  '../dist/src/modules/financial/fiscal-bridge-dispatch.service.js',
);
const { IntegrationSecretValue } = require(
  '../dist/src/modules/integrations/secrets/integration-secret-vault.port.js',
);

function service(runtime) {
  const lookups = [];
  const prisma = {
    integrationConnection: {
      findMany: async ({ where }) => {
        lookups.push(where.environment);
        return [{
          id: 'fiscal-global-' + where.environment,
          capabilities: ['fiscal.bridge'],
          publicConfiguration: {
            baseUrl: 'https://fiscal.example.com/',
            workloadId: 'workload-iron',
          },
        }];
      },
    },
  };
  const dispatch = new FiscalBridgeDispatchService(
    prisma,
    { current: () => runtime },
    { resolveForExternalBoundary: async () => new IntegrationSecretValue('vault-secret') },
    { resolve: async () => ({ externalTenantId: 'nf-tenant', externalUnitId: 'nf-unit' }) },
    {},
    { record: async () => {} },
  );
  return { dispatch, lookups };
}

test('A1 under PROD runtime uses the PROD connection but a HOMOLOG fiscal scope', async () => {
  const { dispatch, lookups } = service('PROD');
  const resolved = await dispatch.resolveBridgeContext('gym-a', { fiscalEnvironment: 'HOMOLOG' });
  assert.deepEqual(lookups, ['PROD']);
  assert.equal(resolved.connectionId, 'fiscal-global-PROD');
  assert.equal(resolved.context.environment, 'HOMOLOG');
  assert.deepEqual(resolved.context.scope, { tenantId: 'nf-tenant', unitId: 'nf-unit' });
});

test('Without an explicit A1 override the fiscal scope follows the IRON runtime', async () => {
  const { dispatch } = service('PROD');
  const resolved = await dispatch.resolveBridgeContext('gym-a');
  assert.equal(resolved.context.environment, 'PROD');
});

test('An unexpected override value never upgrades the scope to production', async () => {
  const { dispatch } = service('HOMOLOG');
  const resolved = await dispatch.resolveBridgeContext('gym-a', { fiscalEnvironment: 'PROD' });
  assert.equal(resolved.context.environment, 'HOMOLOG');
});
