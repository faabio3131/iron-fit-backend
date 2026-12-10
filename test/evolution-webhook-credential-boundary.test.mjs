import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { EvolutionTenantInstanceService } = require('../dist/src/modules/manager-alerts/evolution-tenant-instance.service.js');
const providerKey = randomBytes(32).toString('base64url');
test('Evolution callback authority is per-instance and does not accept the provider API credential', async () => {
  const connection = { id: 'global-connection' };
  const a = { id: 'binding-a', instanceName: 'iron-a', globalConnectionId: connection.id };
  const b = { id: 'binding-b', instanceName: 'iron-b', globalConnectionId: connection.id };
  const updates = [];
  const service = new EvolutionTenantInstanceService({
    evolutionTenantInstance: { findUnique: async ({ where }) => where.instanceName === a.instanceName ? a : b,
      update: async (args) => updates.push(args) },
    integrationConnection: { findFirst: async () => connection },
  }, { current: () => 'HOMOLOG' }, { resolveForExternalBoundary: async () => ({ reveal: () => providerKey }) }, {});
  const bearer = 'Bearer ' + createHmac('sha256', providerKey).update(JSON.stringify(['IRON_EVOLUTION_WEBHOOK_V1', connection.id, a.instanceName])).digest('base64url');
  const payload = { instance: a.instanceName, event: 'CONNECTION_UPDATE', data: { state: 'open' } };
  await assert.rejects(() => service.handleWebhook('Bearer ' + providerKey, payload), e => e.getStatus() === 403);
  await assert.rejects(() => service.handleWebhook(bearer, { ...payload, instance: b.instanceName }), e => e.getStatus() === 403);
  assert.equal(updates.length, 0);
  assert.deepEqual(await service.handleWebhook(bearer, payload), { accepted: true });
  assert.equal(updates[0].where.id, a.id);
});
