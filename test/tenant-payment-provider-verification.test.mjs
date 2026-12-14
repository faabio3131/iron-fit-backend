import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { TenantPaymentReconciliationService } = require('../dist/src/modules/financial/tenant-payment-reconciliation.service.js');
const { IntegrationSecretValue } = require('../dist/src/modules/integrations/secrets/integration-secret-vault.port.js');

function fixture({ status = 'PAID', connection = true, chargeGym = 'gym-a', verifiedPaymentRef = 'payment-a', chargeStatus = 'PENDING', reversalReason, reversedAmount, verifiedUncapturedAttemptRefs } = {}) {
  const calls = { payments: [], refunds: [], audits: [], resolved: [], lookups: [] };
  const charge = {
    id: 'charge-a', gymId: chargeGym, gatewayProviderCode: 'stripe',
    gatewayConnectionId: 'connection-a', gatewayChargeId: 'cs_test_a',
    gatewayRequestId: 'request-a', status: chargeStatus, amount: 5000,
  };
  const service = new TenantPaymentReconciliationService(
    {
      charge: { findFirst: async ({ where }) => where.gymId === charge.gymId ? charge : null },
      integrationConnection: {
        findFirst: async ({ where }) => {
          calls.lookups.push(where);
          if (!connection || where.gymId !== 'gym-a' || where.id !== 'connection-a') return null;
          return { id: 'connection-a', providerCode: 'stripe' };
        },
      },
    },
    { current: () => 'HOMOLOG' },
    {
      resolveForExternalBoundary: async (connectionId, scope) => {
        calls.resolved.push({ connectionId, scope });
        return new IntegrationSecretValue('vault-secret-only');
      },
    },
    {
      require: (provider) => {
        assert.equal(provider, 'stripe');
        return { verifyCheckout: async (input) => {
          assert.equal(input.chargeId, 'charge-a');
          assert.equal(input.providerChargeRef, 'cs_test_a');
          assert.equal(input.amount, 5000);
          assert.equal(input.currency, 'BRL');
          assert.equal(input.environment, 'HOMOLOG');
          return { status, providerPaymentRef: verifiedPaymentRef, paidAt: null, reversalReason, reversedAmount, verifiedUncapturedAttemptRefs };
        } };
      },
    },
    {
      payCharge: async (chargeId, dto, gymId, userId, evidence) => {
        calls.payments.push({ chargeId, dto, gymId, userId, evidence });
        return { idempotent: false };
      },
      refundVerifiedGatewayCharge: async (chargeId, gymId, userId, evidence) => {
        calls.refunds.push({ chargeId, gymId, userId, evidence });
        return { reversalTransactionId: 'reversal-1', idempotent: false };
      },
    },
    { record: async (entry) => calls.audits.push(entry) },
  );
  return { service, calls };
}

test('settlement requires tenant-specific provider API proof before writing financial ledger', async () => {
  const { service, calls } = fixture();
  const result = await service.reconcile('charge-a', 'account-a', 'gym-a', 'owner-a');
  assert.equal(result.booked, true);
  assert.equal(result.providerPaymentRef, 'payment-a');
  assert.deepEqual(calls.resolved, [{
    connectionId: 'connection-a', scope: { scope: 'TENANT', gymId: 'gym-a' },
  }]);
  assert.equal(calls.lookups[0].gymId, 'gym-a');
  assert.equal(calls.lookups[0].scope, 'TENANT');
  assert.equal(calls.payments.length, 1);
  assert.equal(calls.payments[0].dto.accountId, 'account-a');
  assert.equal(calls.payments[0].dto.paymentMethod, 'GATEWAY_STRIPE');
  assert.deepEqual(calls.payments[0].evidence, { connectionId: 'connection-a', paymentRef: 'payment-a' });
  assert.equal(calls.audits[0].next.providerPaymentRef, 'payment-a');
  assert.doesNotMatch(JSON.stringify(calls.audits), /vault-secret-only/);
});

test('pending provider status does not mark charge paid or emit receipt audit', async () => {
  const { service, calls } = fixture({ status: 'PENDING' });
  const result = await service.reconcile('charge-a', 'account-a', 'gym-a', 'owner-a');
  assert.equal(result.booked, false);
  assert.equal(calls.payments.length, 0);
  assert.equal(calls.audits.length, 0);
});

test('foreign-tenant charge and missing payment connection never access Vault or ledger', async () => {
  const foreign = fixture({ chargeGym: 'gym-b' });
  await assert.rejects(() => foreign.service.reconcile('charge-a', 'account-a', 'gym-a', 'owner-a'), /Cobrança não encontrada/);
  assert.equal(foreign.calls.resolved.length, 0);
  const wrong = fixture({ connection: false });
  await assert.rejects(() => wrong.service.reconcile('charge-a', 'account-a', 'gym-a', 'owner-a'), /Conexão de pagamento indisponível/);
  assert.equal(wrong.calls.payments.length, 0);
  assert.equal(wrong.calls.resolved.length, 0);
});

test('verified status with missing payment reference fails closed', async () => {
  const { service, calls } = fixture({ verifiedPaymentRef: null });
  await assert.rejects(() => service.reconcile('charge-a', 'account-a', 'gym-a', 'owner-a'), /referência verificável/);
  assert.equal(calls.payments.length, 0);
});

test('tenant charge read model exposes only gateway safe binding needed for reconciliation', async () => {
  const { tenantChargeReadSelect } = require('../dist/src/modules/financial/charge-read-model.js');
  assert.equal(tenantChargeReadSelect.gatewayConnectionId, true);
  assert.equal(tenantChargeReadSelect.gatewayProviderCode, true);
  assert.equal('secretReference' in tenantChargeReadSelect, false);
  assert.equal('providerSecret' in tenantChargeReadSelect, false);
});

test('full verified refund books exactly one compensating reversal with payment evidence', async () => {
  const { service, calls } = fixture({
    status: 'REVERSED', reversalReason: 'FULL_REFUND',
    reversedAmount: 5000, chargeStatus: 'PAID',
  });
  const result = await service.reconcile('charge-a', 'account-a', 'gym-a', 'owner-a');
  assert.equal(result.status, 'REFUNDED');
  assert.equal(result.reversalBooked, true);
  assert.equal(result.fiscalReviewRequired, true);
  assert.equal(result.fiscalCancellationRequested, undefined);
  assert.equal(result.reversalTransactionId, 'reversal-1');
  assert.equal(calls.payments.length, 0);
  assert.equal(calls.refunds.length, 1);
  assert.deepEqual(calls.refunds[0].evidence, {
    connectionId: 'connection-a', paymentRef: 'payment-a', refundedAmount: 5000,
  });
});

test('partial refund and chargeback require review, never book full reversal', async () => {
  for (const [reversalReason, reversedAmount] of [
    ['PARTIAL_REFUND', 1000], ['CHARGEBACK', 5000],
  ]) {
    const { service, calls } = fixture({
      status: 'REVERSED', reversalReason, reversedAmount, chargeStatus: 'PAID',
    });
    const result = await service.reconcile('charge-a', 'account-a', 'gym-a', 'owner-a');
    assert.equal(result.status, 'MANUAL_REVIEW');
    assert.equal(result.requiresReview, true);
    assert.equal(result.fiscalReviewRequired, true);
    assert.equal(result.fiscalCancellationRequested, undefined);
    assert.equal(calls.refunds.length, 0);
    assert.equal(calls.payments.length, 0);
    assert.equal(calls.audits[0].action, 'FINANCIAL_GATEWAY_REVERSAL_REQUIRES_REVIEW');
    assert.equal(calls.audits[0].next.reversalReason, reversalReason);
  }
});

test('ambiguous attempts never book or reverse, including a previously paid charge', async () => {
  const pending=fixture({status:'AMBIGUOUS',verifiedPaymentRef:null});
  const result=await pending.service.reconcile('charge-a','account-a','gym-a','owner-a');
  assert.equal(result.status,'AMBIGUOUS');
  assert.equal(result.booked,false);
  for(const key of ['payments','refunds','audits']) assert.equal(pending.calls[key].length,0);
  const paid=fixture({status:'AMBIGUOUS',chargeStatus:'PAID',verifiedPaymentRef:null});
  await assert.rejects(paid.service.reconcile('charge-a','account-a','gym-a','owner-a'),
    /Baixa anterior diverge/);
  for(const key of ['payments','refunds','audits']) assert.equal(paid.calls[key].length,0);
});
test('canonical settlement records provider-verified terminal non-capture evidence without credentials',async()=>{
  const {service,calls}=fixture({verifiedUncapturedAttemptRefs:['terminal-uncaptured-a']});
  const result=await service.reconcile('charge-a','account-a','gym-a','owner-a');
  assert.equal(result.booked,true);
  assert.equal(calls.payments.length,1);
  assert.equal(calls.refunds.length,0);
  assert.deepEqual(calls.audits[0].next.verifiedUncapturedAttemptRefs,['terminal-uncaptured-a']);
  assert.equal(calls.audits[0].next.verificationRule,'EXPLICIT_TERMINAL_NON_CAPTURE');
  assert.doesNotMatch(JSON.stringify(calls.audits),/vault-secret-only/);
});
