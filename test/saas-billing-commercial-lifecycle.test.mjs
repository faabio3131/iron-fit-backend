import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const source = (path) => readFile(path, 'utf8');

test('Block 3 preserves the legacy FM-to-academy billing engine for migration/history', async () => {
  const schema = await source('prisma/schema.prisma');
  const migration = await source('prisma/migrations/20260926021500_saas_billing_lifecycle/migration.sql');
  for (const model of ['SaasPlanPrice','SaasBillingAgreement','SaasCheckoutSession','SaasInvoice','SaasPayment','SaasRefund','SaasWebhookEvent','SaasBillingReconciliation']) {
    assert.match(schema, new RegExp('model ' + model));
    assert.match(migration, new RegExp('CREATE TABLE "' + model + '"'));
  }
  assert.match(schema, /model Subscription \{/);
  assert.match(schema, /model Charge \{/);
  assert.match(schema, /tenantProductSubscriptionId\s+String\s+@unique/);
  assert.match(migration, /SaasBillingAgreement_one_live_per_gym/);
});

test('pricing is PUBLISHED-plan-version based and tenant mutations cannot spoof gymId', async () => {
  const service = await source('src/modules/saas-billing/saas-billing.service.ts');
  const controller = await source('src/modules/saas-billing/saas-billing.controller.ts');
  const dto = await source('src/modules/saas-billing/dto/saas-billing.dto.ts');
  assert.match(service, /ProductPlanVersionStatus\.PUBLISHED/);
  assert.match(service, /priceCode/);
  assert.equal(/if\s*\(\s*plan\s*===/.test(service), false);
  assert.match(controller, /user\?\.activeGymId \?\? user\?\.gymId/);
  assert.match(controller, /@UseGuards\(JwtAuthGuard, RolesGuard, StepUpGuard\)/);
  assert.match(controller, /@Roles\('SUPER_ADMIN', 'OWNER'\)/);
  assert.match(controller, /billingAuthority: 'FM_COMMAND'/);
  assert.doesNotMatch(controller, /@Post\('checkout'\)|@Post\('change-plan'\)|@Post\('cancel'\)/);
  assert.equal(dto.includes('gymId'), false);
});

test('internal sandbox verifies HMAC and is forbidden in production', async () => {
  const { InternalSandboxBillingAdapter } = require('../dist/src/modules/saas-billing/adapters/internal-sandbox-billing.adapter.js');
  const { canonicalBillingPayload } = require('../dist/src/modules/saas-billing/contracts/saas-billing-provider.port.js');
  const secret = '0123456789abcdef0123456789abcdef';
  const dev = { get(key) {
    if (key === 'SAAS_BILLING_SANDBOX_ENABLED') return 'true';
    if (key === 'SAAS_BILLING_SANDBOX_SECRET') return secret;
    if (key === 'NODE_ENV') return 'development';
    if (key === 'IRON_RUNTIME_ENV') return 'DEV';
    if (key === 'DATABASE_URL') return 'postgresql://fixture@127.0.0.1/iron_ci';
    return undefined;
  }};
  const adapter = new InternalSandboxBillingAdapter(dev);
  const payload = { eventId:'evt-1', eventType:'checkout.completed', occurredAt:'2026-09-26T00:00:00.000Z', data:{ providerSessionRef:'sandbox_checkout_a' } };
  const signature = createHmac('sha256', secret).update(canonicalBillingPayload(payload)).digest('hex');
  assert.doesNotThrow(() => adapter.verifyWebhook(payload, 'sha256=' + signature));
  assert.throws(() => adapter.verifyWebhook(payload, 'sha256=' + '0'.repeat(64)));

  const prod = new InternalSandboxBillingAdapter({ get(key) {
    if (key === 'SAAS_BILLING_SANDBOX_ENABLED') return 'true';
    if (key === 'SAAS_BILLING_SANDBOX_SECRET') return secret;
    if (key === 'NODE_ENV') return 'production';
    return undefined;
  }});
  assert.throws(() => prod.assertAvailable(), /proibido neste ambiente/);
});

test('legacy webhook/payment replay invariants remain internal while public provider webhook is removed', async () => {
  const schema = await source('prisma/schema.prisma');
  const controller = await source('src/modules/saas-billing/saas-billing.controller.ts');
  const service = await source('src/modules/saas-billing/saas-billing.service.ts');
  assert.match(schema, /@@unique\(\[providerCode, providerEventId\]\)/);
  assert.match(schema, /@@unique\(\[providerCode, providerPaymentRef\]\)/);
  assert.match(schema, /requestId\s+String\s+@unique/);
  assert.doesNotMatch(controller, /webhooks\/:providerCode|x-saas-billing-signature/);
  assert.match(service, /verifyWebhook\(dto, signature(?:, provider\.context)?\)/);
  assert.match(service, /Webhook eventId reutilizado com payload diferente/);
});

test('paid webhook uses canonical Product subscription lifecycle inside the billing transaction', async () => {
  const billing = await source('src/modules/saas-billing/saas-billing.service.ts');
  const lifecycle = await source('src/modules/product-entitlements/tenant-product-subscription-lifecycle.service.ts');
  assert.match(lifecycle, /transitionWithTx/);
  assert.match(billing, /this\.lifecycle\.transitionWithTx\(\s*tx,/);
  assert.match(billing, /tenantProductSubscriptionId: nextSubscriptionId/);
  assert.equal(billing.includes('.subscription.create'), false);
  assert.equal(billing.includes('.charge.create'), false);
});

test('upgrade, downgrade, recurrence, dunning, refund and reconciliation policies are explicit', async () => {
  const billing = await source('src/modules/saas-billing/saas-billing.service.ts');
  for (const invariant of [
    'IMMEDIATE_REMAINING_PERIOD_DELTA',
    'NO_IMMEDIATE_REFUND_EFFECTIVE_NEXT_PERIOD',
    'SAAS_RECURRING_INVOICE_CREATED',
    'SAAS_DUNNING_PAST_DUE',
    'SAAS_DUNNING_SUSPENDED',
    'REFUND_DOES_NOT_MUTATE_ACCESS',
    'SAAS_BILLING_RECONCILIATION_RUN',
    'SAAS_BILLING_FISCAL_HANDOFF_PENDING_CAPABILITY',
  ]) assert.match(billing, new RegExp(invariant));
  assert.match(billing, /status: TenantProductSubscriptionStatus\.SUSPENDED/);
  assert.match(billing, /data: \{ status: TenantProductSubscriptionStatus\.ACTIVE \}/);
});

test('refund section never mutates canonical access', async () => {
  const billing = await source('src/modules/saas-billing/saas-billing.service.ts');
  const section = billing.slice(billing.indexOf('async refund('), billing.indexOf('async reconcile('));
  assert.equal(section.includes('tenantProductSubscription.update'), false);
  assert.equal(section.includes('tenantProductSubscription.updateMany'), false);
  assert.match(section, /Refund excede valor pago do invoice SaaS/);
});

test('documentation and environment make external-homologation boundary explicit', async () => {
  const doc = await source('docs/SAAS_BILLING_COMMERCIAL_LIFECYCLE.md');
  const env = await source('.env.example');
  const workflow = await source('.github/workflows/iron-s0-quality.yml');
  assert.match(doc, /Providers, contas recebedoras, webhook e credenciais FM pertencem ao FM Command/);
  assert.match(doc, /fail-closed para novas mutações locais de billing FM→academia/);
  assert.match(env, /SAAS_BILLING_SANDBOX_ENABLED=false/);
  assert.match(env, /dunning grace are governed by the APPROVED Commercial Launch Matrix/);
  assert.doesNotMatch(env, /SAAS_BILLING_DUNNING_GRACE_DAYS=/);
  assert.doesNotMatch(env, /SAAS_BILLING_INVOICE_DUE_DAYS=/);
  assert.match(workflow, /npm audit --audit-level=high/);
  assert.match(workflow, /npx prisma generate/);
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /npm run build/);
  assert.match(workflow, /npm run test:smoke/);
});


test('legacy financial writes are rejected before DB or provider access outside explicit disposable sandbox', async () => {
  const { SaasBillingService } = require('../dist/src/modules/saas-billing/saas-billing.service.js');
  const keys = ['NODE_ENV','IRON_RUNTIME_ENV','DATABASE_URL','SAAS_BILLING_SANDBOX_ENABLED'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const never = new Proxy({}, { get() { throw new Error('MUST_NOT_ACCESS_DEPENDENCY'); } });
  const service = new SaasBillingService(never, never, never, never, never, never);
  try {
    for (const [runtime, db, enabled] of [
      ['PROD','postgresql://fixture@127.0.0.1/iron_ci','true'],
      ['DEV','postgresql://fixture@db.invalid/iron_ci','true'],
      ['DEV','postgresql://fixture@127.0.0.1/iron_ci','false'],
    ]) {
      Object.assign(process.env,{NODE_ENV:'development',IRON_RUNTIME_ENV:runtime,DATABASE_URL:db,SAAS_BILLING_SANDBOX_ENABLED:enabled});
      for (const call of [
        () => service.createCheckout('gym','actor',{}),
        () => service.changePlan('gym','actor',{}),
        () => service.cancel('gym','actor',{}),
        () => service.processWebhook('INTERNAL_SANDBOX','',{}),
        () => service.runRecurrence({}),
        () => service.runDunning({}),
        () => service.refund({amountMinor:1}),
        () => service.reconcile(),
      ]) await assert.rejects(call(), /autoridade FM Command/);
    }
  } finally {
    for (const key of keys) original[key] === undefined ? delete process.env[key] : process.env[key] = original[key];
  }
});


async function withDisposableBilling(fn) {
  const keys = ['NODE_ENV','IRON_RUNTIME_ENV','DATABASE_URL','SAAS_BILLING_SANDBOX_ENABLED'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, {NODE_ENV:'test',IRON_RUNTIME_ENV:'DEV',
    DATABASE_URL:'postgresql://fixture@127.0.0.1/iron_ci',SAAS_BILLING_SANDBOX_ENABLED:'true'});
  try { return await fn(); }
  finally { for (const key of keys) original[key] === undefined ? delete process.env[key] : process.env[key] = original[key]; }
}
test('dunning rechecks invoice settlement, deadline and suspended agreement within the transaction', () => withDisposableBilling(async () => {
  const { SaasBillingService } = require('../dist/src/modules/saas-billing/saas-billing.service.js');
  const dueAt=new Date(Date.now()-864000000);
  const agreement={id:'agreement',status:'ACTIVE',gymId:'gym',tenantProductSubscriptionId:'sub'};
  const fixtures=[
    {id:'paid',status:'PAID',dueAt,agreement},
    {id:'future',status:'OPEN',dueAt:new Date(Date.now()+864000000),agreement},
    {id:'suspended',status:'OPEN',dueAt,agreement:{...agreement,status:'SUSPENDED'}},
    {id:'overdue',status:'OPEN',dueAt,agreement},
  ];
  const writes=[],audits=[];
  const tx={saasInvoice:{findUnique:async({where})=>fixtures.find(x=>x.id===where.id)},
    saasBillingAgreement:{update:async(args)=>writes.push(args)},
    tenantProductSubscription:{updateMany:async(args)=>writes.push(args)}};
  const prisma={saasInvoice:{findMany:async()=>fixtures.map(x=>({id:x.id}))},
    $transaction:async(fn,opts)=>{assert.equal(opts.isolationLevel,'Serializable');return fn(tx)}};
  const svc=new SaasBillingService(prisma,{}, {currentApproved:async()=>({policy:{invoiceDueDays:0,dunningGraceDays:7}})}, {record:async(...args)=>audits.push(args)}, {}, {});
  const result=await svc.runDunning({});
  assert.equal(result.suspended,1);
  assert.equal(result.pastDue,0);
  assert.equal(writes.length,2);
  assert.equal(audits.length,1);
  assert.equal(audits[0][0].next.invoiceId,'overdue');
}));
test('sandbox refund rejects stale replay and reserves pending amounts within serializable transaction', () => withDisposableBilling(async () => {
  const { SaasBillingService } = require('../dist/src/modules/saas-billing/saas-billing.service.js');
  const { InternalSandboxBillingAdapter } = require('../dist/src/modules/saas-billing/adapters/internal-sandbox-billing.adapter.js');
  const config={get:key=>key==='SAAS_BILLING_PROVIDER'?'INTERNAL_SANDBOX':key==='SAAS_BILLING_SANDBOX_SECRET'?'synthetic-refund-fixture-'.repeat(2):process.env[key]};
  const sandbox=new InternalSandboxBillingAdapter(config);
  let transactions=0, invoiceReads=0, refundWrites=0;
  let replay=null;
  const invoice={id:'inv',gymId:'gym',currency:'BRL',status:'PAID',payments:[{id:'pay',status:'SUCCEEDED',amountMinor:100,currency:'BRL',providerPaymentRef:'fixture'}],
    refunds:[{paymentId:'pay',amountMinor:80,status:'PENDING'}],agreement:{}};
  const tx={saasRefund:{findUnique:async()=>replay,create:async({data})=>{refundWrites++;return data}},
    saasInvoice:{findUnique:async()=>{invoiceReads++;return invoice},update:async()=>{}},saasPayment:{update:async()=>{}}};
  const prisma={$transaction:async(fn,opts)=>{transactions++;assert.equal(opts.isolationLevel,'Serializable');return fn(tx)}};
  const svc=new SaasBillingService(prisma,config,{}, {record:async()=>{}},{},sandbox);
  const request={invoiceId:'inv',requestId:'r1',amountMinor:21,reason:'fixture'};
  await assert.rejects(svc.refund(request), /Refund excede/);
  assert.equal(transactions,1);assert.equal(invoiceReads,1);assert.equal(refundWrites,0);
  replay={invoiceId:'inv',requestId:'r1',amountMinor:20,reason:'fixture'};
  await assert.rejects(svc.refund(request), /reutilizado com dados diferentes/);
  assert.equal(invoiceReads,1);assert.equal(refundWrites,0);
  assert.equal((await svc.refund({...request,amountMinor:20})).idempotent,true);
  replay=null;
  const success=await svc.refund({...request,requestId:'r2',amountMinor:20});
  assert.equal(success.idempotent,false);assert.equal(success.status,'SUCCEEDED');assert.equal(refundWrites,1);
}));
