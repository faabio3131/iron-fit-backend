import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { monthlyCycle, AiMonthlyQuotaService } = require('../dist/src/modules/ai/runtime/ai-monthly-quota.service.js');

test('AI monthly billing anniversary clamps month-end and never accumulates unused quotas', () => {
  const anchor = new Date('2026-01-31T15:20:00.000Z');
  assert.equal(monthlyCycle(anchor, new Date('2026-02-28T15:20:01Z')).start.toISOString(), '2026-02-28T15:20:00.000Z');
  assert.equal(monthlyCycle(anchor, new Date('2026-02-28T15:20:01Z')).end.toISOString(), '2026-03-31T15:20:00.000Z');
  assert.equal(monthlyCycle(anchor, new Date('2027-01-30T15:20:01Z')).start.toISOString(), '2026-12-31T15:20:00.000Z');
});

function harness(allowance = 2, options = {}) {
  const rows = [];
  const subscription = {
    effectiveFrom: new Date('2026-01-17T00:00:00.000Z'),
    saasBillingAgreement: null,
    planVersion: {
      version: options.version ?? 2,
      productPlan: { code: options.planCode ?? 'IRON_B6_BASIC' },
    },
  };
  const firstSubscription = { effectiveFrom: subscription.effectiveFrom };
  const match = (r, w) => Object.entries(w).every(([k,v]) => {
    if(k === 'OR') return v.some(clause => match(r,clause));
    if(v instanceof Date) return r[k]?.getTime() === v.getTime();
    if(v && typeof v === 'object') return Object.entries(v).every(([op,x]) => op==='in' ? x.includes(r[k]) : op==='gte' ? r[k]>=x : op==='lte' ? r[k]<=x : op==='gt' ? r[k]>x : op==='lt' ? r[k]<x : false);
    return r[k] === v;
  });
  const count = async ({ where }) => rows.filter(r=>match(r,where)).length;
  const revocations = [];
  const tx = {
    tenantProductSubscription: { findFirst: async ({orderBy}) => orderBy.effectiveFrom==='asc' ? firstSubscription : options.inactive ? null : subscription },
    aiCreditRevocation: {
      findUnique: async ({where}) => revocations.find(r => r.sourceInvoiceId === where.sourceInvoiceId) ?? null,
      create: async ({data}) => { revocations.push(data); return data; },
    },
    aiCreditGrant: {
      findUnique: async ({ where }) => grants.find(g => g.sourceInvoiceId === where.sourceInvoiceId) ?? null,
      aggregate: async ({ where }) => ({ _sum: { units: grants.filter(g=>match(g,where)).reduce((sum,g) => sum+g.units, 0) } }),
      create: async ({ data }) => {
        const row = { ...data, id: 'grant-' + (grants.length + 1), revokedAt: null };
        grants.push(row); return row;
      },
      updateMany: async ({ where, data }) => {
        const row = grants.find(g => g.id === where.id && g.revokedAt === null);
        if (!row) return { count: 0 };
        row.revokedAt = data.revokedAt; return { count: 1 };
      },
    },
    aiMonthlyConsumption: {
      count,
      findFirst: async ({ where }) => rows.find(r=>match(r,where)) ?? null,
      create: async ({ data }) => { rows.push({...data,createdAt:new Date()}); return data; },
    }
  };
  const grants = [];
  const prisma = {
    tenantProductSubscription: tx.tenantProductSubscription,
    aiCreditGrant: tx.aiCreditGrant,
    aiMonthlyConsumption: {
      count,
      updateMany: async ({ where, data }) => {
        let updated = 0;
        for (const row of rows) if (row.tenantId === where.tenantId &&
          row.group === where.group && row.requestId === where.requestId &&
          row.periodStart.getTime() === where.periodStart.getTime() && row.state === where.state) {
          row.state = data.state; updated++;
        }
        return { count: updated };
      },
    },
    $transaction: async (cb, options) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return cb(tx);
    }
  };
  const entitlements = { resolveFeature: async (_, key) => {
    if (key === 'ai.workout_generation' || key === 'ai.content_recommendation') {
      return {
        value: options.featureEnabled ?? true,
        plan: options.mismatchPlan
          ? { code: 'IRON_OTHER', version: 1 }
          : { code: options.planCode, version: options.version ?? 1 },
      };
    }
    assert.ok(['ai.workout_monthly_max','ai.advisory_monthly_max'].includes(key));
    return { value: allowance };
  }};
  const audits = [];
  return {
    service: new AiMonthlyQuotaService(prisma, entitlements, { record: async record => audits.push(record) }),
    rows, grants, audits, subscription,
  };
}

test('annual paid subscriptions still use a monthly quota, not an annual pool', async () => {
  const {service} = harness(20);
  // A yearly period must not turn one month of credits into twelve months of credits.
  const cycle = monthlyCycle(new Date('2026-01-31T00:00:00Z'), new Date('2026-11-09T12:00:00Z'));
  assert.equal(cycle.start.toISOString(), '2026-10-31T00:00:00.000Z');
  assert.equal(cycle.end.toISOString(), '2026-11-30T00:00:00.000Z');
  assert.equal((await service.usage('gym-a','WORKOUT_GENERATION')).allowance,20);
});

test('AI quota reserves once per tenant/request and denies replay and overage', async () => {
  const {service} = harness(2);
  const one = await service.reserve('gym-a', 'WORKOUT_GENERATION', 'first');
  const two = await service.reserve('gym-a', 'WORKOUT_GENERATION', 'second');
  assert.equal(one.allowed, true);
  assert.equal(two.allowed, true);
  assert.deepEqual((await service.reserve('gym-a','WORKOUT_GENERATION','third')).code,'AI_MONTHLY_QUOTA_EXHAUSTED');
  assert.equal((await service.reserve('gym-a','WORKOUT_GENERATION','first')).code,'AI_QUOTA_REQUEST_REPLAY');
  await service.finalize('gym-a','WORKOUT_GENERATION','first',one.periodStart,true);
  await service.finalize('gym-a','WORKOUT_GENERATION','second',two.periodStart,false);
  assert.equal((await service.reserve('gym-a','WORKOUT_GENERATION','fourth')).allowed,true);
  assert.equal((await service.usage('gym-a','WORKOUT_GENERATION')).used,2);
});

test('AI quota is fail-closed without a positive commercial entitlement', async () => {
  const {service} = harness(0);
  assert.equal((await service.reserve('gym-a','WORKOUT_GENERATION','req')).allowed,false);
  assert.equal((await service.usage('gym-a','WORKOUT_GENERATION')).allowance,0);
});

test('AI workouts and advisory quota are independently metered', async () => {
  const {service} = harness(1);
  assert.equal((await service.reserve('gym-a','WORKOUT_GENERATION','one')).allowed,true);
  assert.equal((await service.reserve('gym-a','ADVISORY_CHAT','two')).allowed,true);
  assert.equal((await service.reserve('gym-a','WORKOUT_GENERATION','three')).allowed,false);
});

test('FMCC paid invoice grants one non-rollover pack, idempotently; refund revokes credits', async () => {
  const {service, grants, audits} = harness(50);
  const payload = { tenantId: 'gym-a', sourceInvoiceId: 'fmcc:invoice-123', packageCode: 'IRON_AI_WORKOUT_100', paymentStatus: 'PAID' };
  const created = await service.grantPaidWorkoutPack(payload);
  assert.equal(created.idempotent, false);
  assert.equal(created.units, 100);
  assert.equal((await service.usage('gym-a','WORKOUT_GENERATION')).allowance,150);
  assert.equal((await service.grantPaidWorkoutPack(payload)).idempotent,true);
  assert.equal(grants.length,1);
  assert.equal(audits.length,1);
  await assert.rejects(() => service.grantPaidWorkoutPack({ ...payload, tenantId: 'gym-b' }), /utilizada/);
  const revoked = await service.revokePaidWorkoutPack({ tenantId:'gym-a', sourceInvoiceId:payload.sourceInvoiceId });
  assert.equal(revoked.revoked,1);
  assert.equal(audits.length,2);
  assert.equal((await service.usage('gym-a','WORKOUT_GENERATION')).allowance,50);
  assert.equal((await service.revokePaidWorkoutPack({ tenantId:'gym-a', sourceInvoiceId:payload.sourceInvoiceId })).idempotent,true);
  await assert.rejects(() => service.grantPaidWorkoutPack(payload), /revogada/);
});

test('FMCC credit import rejects unpaid, unknown and forged package requests', async () => {
  const {service, grants} = harness(50);
  for (const change of [{ paymentStatus:'OPEN' }, { packageCode:'IRON_AI_WORKOUT_UNLIMITED' }, {sourceInvoiceId:'bad'}]) {
    await assert.rejects(() => service.grantPaidWorkoutPack({
      tenantId:'gym-a', sourceInvoiceId:'fmcc:invoice-123', packageCode:'IRON_AI_WORKOUT_100',
      paymentStatus:'PAID', ...change,
    }));
  }
  assert.equal(grants.length,0);
});

test('immutable historical V1 and V1_TRIAL retain bounded monthly AI access',async()=>{
  for(const [planCode,workouts,advisory] of [
    ['IRON_V1_TRIAL',10,20],
    ['IRON_V1',50,100],
  ]) {
    const {service}=harness(0,{planCode,version:1});
    const workout=await service.usage('gym-a','WORKOUT_GENERATION');
    const chat=await service.usage('gym-a','ADVISORY_CHAT');
    assert.equal(workout.allowance,workouts,planCode);
    assert.equal(chat.allowance,advisory,planCode);
    assert.equal(workout.extraAllowance,0);
  }
});

test('legacy fallback is not an entitlement escalation or a path to unlimited AI',async()=>{
  for(const options of [
    {planCode:'IRON_V1',version:1,featureEnabled:false},
    {planCode:'IRON_V1_TRIAL',version:1,mismatchPlan:true},
  ]) {
    const {service}=harness(1000,options);
    assert.equal((await service.usage('gym-a','WORKOUT_GENERATION')).allowance,0);
    assert.equal((await service.reserve('gym-a','WORKOUT_GENERATION','one')).allowed,false);
  }
  // A later published plan version without explicit LIMIT does NOT inherit v1 fallback.
  const upgraded=harness(0,{planCode:'IRON_V1',version:2});
  assert.equal((await upgraded.service.usage('gym-a','WORKOUT_GENERATION')).allowance,0);
  // A forged commercial SKU also cannot claim legacy V1 allowance.
  const commercial=harness(0,{planCode:'IRON_START',version:1});
  assert.equal((await commercial.service.usage('gym-a','WORKOUT_GENERATION')).allowance,0);
});

test('plan transition retains the original cycle and existing reservations and paid packs',async()=>{
  const {service,rows,grants,subscription}=harness(2);
  const initial=await service.usage('gym-a','WORKOUT_GENERATION');
  const now=new Date();
  const legacyStart=new Date(now.getTime()-86400000);
  const legacyEnd=new Date(now.getTime()+86400000);
  rows.push({tenantId:'gym-a',group:'WORKOUT',periodStart:legacyStart,periodEnd:legacyEnd,requestId:'legacy',state:'CONSUMED',createdAt:legacyStart});
  grants.push({tenantId:'gym-a',group:'WORKOUT',periodStart:legacyStart,periodEnd:legacyEnd,units:100,revokedAt:null});
  subscription.effectiveFrom=now;
  subscription.saasBillingAgreement={currentPeriodStart:now,currentPeriodEnd:new Date(now.getTime()+86400000*365)};
  const after=await service.usage('gym-a','WORKOUT_GENERATION');
  assert.equal(+after.periodStart,+initial.periodStart);
  assert.equal(after.used,1);
  assert.equal(after.extraAllowance,100);
  assert.equal((await service.reserve('gym-a','WORKOUT_GENERATION','legacy')).code,'AI_QUOTA_REQUEST_REPLAY');
  const expired=await service.usage('gym-a','WORKOUT_GENERATION',undefined,new Date(+legacyEnd+1));
  assert.equal(expired.extraAllowance,0,'legacy grant must expire at its original date');
});

test('paid grant replay remains idempotent after subscription becomes inactive',async()=>{
  const options={};const {service}=harness(2,options);
  const payload={tenantId:'gym-a',sourceInvoiceId:'fmcc:invoice-456',packageCode:'IRON_AI_WORKOUT_100',paymentStatus:'PAID'};
  const first=await service.grantPaidWorkoutPack(payload);
  options.inactive=true;
  const replay=await service.grantPaidWorkoutPack(payload);
  assert.equal(replay.idempotent,true);assert.equal(replay.grantId,first.grantId);
  await assert.rejects(()=>service.grantPaidWorkoutPack({...payload,sourceInvoiceId:'fmcc:invoice-789'}),err=>err.getStatus()===503&&/assinatura ativa/.test(err.message));
  options.inactive=false;
  const recovered=await service.grantPaidWorkoutPack({...payload,sourceInvoiceId:'fmcc:invoice-789'});
  assert.equal(recovered.idempotent,false);
  assert.equal((await service.grantPaidWorkoutPack({...payload,sourceInvoiceId:'fmcc:invoice-789'})).grantId,recovered.grantId);
});
