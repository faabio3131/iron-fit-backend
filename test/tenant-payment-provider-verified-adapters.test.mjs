import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { StripeCheckoutAdapter } = require('../dist/src/modules/financial/stripe-checkout.adapter.js');
const { MercadoPagoCheckoutAdapter } = require('../dist/src/modules/financial/mercado-pago-checkout.adapter.js');
const { IntegrationSecretValue } = require('../dist/src/modules/integrations/secrets/integration-secret-vault.port.js');

const stripe = {
  chargeId: 'charge-a', providerChargeRef: 'cs_test_abc', amount: 4990,
  currency: 'BRL', environment: 'HOMOLOG', credential: new IntegrationSecretValue('secret-a'),
};
const mp = {
  chargeId: 'charge-b', providerChargeRef: 'pref-b', amount: 4990,
  currency: 'BRL', environment: 'HOMOLOG', credential: new IntegrationSecretValue('secret-b'),
};

test('Stripe verifies session, PaymentIntent and charge before receipt is PAID', async () => {
  const old = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push(String(url));
    assert.equal(init.headers.authorization, 'Bearer secret-a');
    if (String(url).includes('/checkout/sessions/')) {
      return new Response(JSON.stringify({
        id: 'cs_test_abc', client_reference_id: 'charge-a',
        metadata: { iron_charge_id: 'charge-a' }, amount_total: 4990, currency: 'brl',
        mode: 'payment', payment_status: 'paid', status: 'complete',
        payment_intent: 'pi_test_abc', livemode: false,
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      id: 'pi_test_abc', currency: 'brl', amount: 4990,
      amount_received: 4990, livemode: false, status: 'succeeded',
      latest_charge: {
        id: 'ch_test_abc', payment_intent: 'pi_test_abc',
        amount: 4990, currency: 'brl', paid: true, status: 'succeeded',
        refunded: false, disputed: false, amount_refunded: 0,
      },
    }), { status: 200 });
  };
  try {
    const adapter = new StripeCheckoutAdapter({ register: () => {} });
    const result = await adapter.verifyCheckout(stripe);
    assert.equal(result.status, 'PAID');
    assert.equal(result.providerPaymentRef, 'pi_test_abc');
    assert.equal(urls.length, 2);
    await assert.rejects(() => adapter.verifyCheckout({ ...stripe, environment: 'PROD' }), /STRIPE_VERIFICATION_MISMATCH/);
  } finally { globalThis.fetch = old; }
});

test('Stripe refuses paid checkout when PaymentIntent has been refunded or disputed', async () => {
  const old = globalThis.fetch;
  for (const variant of [{ refunded: true }, { disputed: true }, { amount_refunded: 100 }]) {
    globalThis.fetch = async (url) => new Response(JSON.stringify(
      String(url).includes('/checkout/sessions/') ? {
        id: 'cs_test_abc', client_reference_id: 'charge-a', metadata: { iron_charge_id: 'charge-a' },
        amount_total: 4990, currency: 'brl', mode: 'payment', payment_status: 'paid',
        status: 'complete', payment_intent: 'pi_test_abc', livemode: false,
      } : {
        id: 'pi_test_abc', currency: 'brl', amount: 4990, amount_received: 4990,
        livemode: false, status: 'succeeded', latest_charge: {
          id: 'ch_test_abc', payment_intent: 'pi_test_abc', amount: 4990,
          currency: 'brl', paid: true, status: 'succeeded',
          refunded: false, disputed: false, amount_refunded: 0, ...variant,
        },
      }), { status: 200 });
    const adapter = new StripeCheckoutAdapter({ register: () => {} });
    assert.equal((await adapter.verifyCheckout(stripe)).status, 'REVERSED');
  }
  globalThis.fetch = old;
});

test('Stripe refuses paid session amount or identity mismatch without financial mutation', async () => {
  const old = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    id: 'cs_test_abc', client_reference_id: 'foreign-charge',
    metadata: { iron_charge_id: 'foreign-charge' }, amount_total: 4990, currency: 'brl',
    mode: 'payment', payment_status: 'paid', status: 'complete', livemode: false,
  }), { status: 200 });
  try {
    const adapter = new StripeCheckoutAdapter({ register: () => {} });
    await assert.rejects(() => adapter.verifyCheckout(stripe), /STRIPE_VERIFICATION_MISMATCH/);
  } finally { globalThis.fetch = old; }
});

test('Mercado Pago verifies merchant-scoped payment after separate search and full read', async () => {
  const old = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push(String(url));
    assert.equal(init.headers.authorization, 'Bearer secret-b');
    if (String(url).includes('/payments/search')) return new Response(JSON.stringify({
      paging: { total: 1 }, results: [{ id: 12345, external_reference: 'charge-b' }],
    }), { status: 200 });
    return new Response(JSON.stringify({
      id: 12345, external_reference: 'charge-b', transaction_amount: 49.9,
      currency_id: 'BRL', status: 'approved', status_detail: 'accredited',
      amount_refunded: 0, date_approved: '2026-10-29T16:00:00Z',
    }), { status: 200 });
  };
  try {
    const adapter = new MercadoPagoCheckoutAdapter({ register: () => {} });
    const result = await adapter.verifyCheckout(mp);
    assert.equal(result.status, 'PAID');
    assert.equal(result.providerPaymentRef, '12345');
    assert.equal(urls.length, 2);
    assert.ok(urls[0].includes('external_reference=charge-b'));
    assert.equal(urls[1], 'https://api.mercadopago.com/v1/payments/12345');
  } finally { globalThis.fetch = old; }
});

function mercadoPagoAttempt(id, status='approved', extra={}) {
  return {id,external_reference:'charge-b',transaction_amount:49.9,currency_id:'BRL',
    status,status_detail:'accredited',amount_refunded:0,date_approved:'2026-10-29T16:00:00Z',...extra};
}
function installMercadoPagoSearch(attempts) {
  const reads=[];
  globalThis.fetch=async(url,init)=>{
    assert.equal(init.headers.authorization,'Bearer secret-b');
    assert.equal(init.redirect,'error');
    const endpoint=String(url);
    if(endpoint.includes('/payments/search')) return new Response(JSON.stringify({
      paging:{total:attempts.length},
      results:attempts.map(p=>({id:p.id,external_reference:'charge-b'})),
    }));
    const id=endpoint.split('/').at(-1);reads.push(id);
    const row=attempts.find(p=>String(p.id)===id);
    assert.ok(row);
    return new Response(JSON.stringify(row));
  };
  return reads;
}
test('Mercado Pago accepts one verified settlement after rejected card attempts, not the latest attempt', async () => {
  const old=globalThis.fetch;
  try {
    const adapter=new MercadoPagoCheckoutAdapter({register:()=>{}});
    const reads=installMercadoPagoSearch([mercadoPagoAttempt(2,'rejected'),mercadoPagoAttempt(1)]);
    assert.equal((await adapter.verifyCheckout(mp)).providerPaymentRef,'1');
    assert.deepEqual(reads,['2','1']);
    installMercadoPagoSearch([mercadoPagoAttempt(1,'refunded',{amount_refunded:49.9}),mercadoPagoAttempt(2,'rejected')]);
    assert.deepEqual(await adapter.verifyCheckout(mp),{
      status:'REVERSED',providerPaymentRef:'1',paidAt:null,reversalReason:'FULL_REFUND',reversedAmount:4990,
    });
    installMercadoPagoSearch([mercadoPagoAttempt(1,'rejected'),mercadoPagoAttempt(2,'rejected')]);
    assert.deepEqual(await adapter.verifyCheckout(mp),{status:'PENDING',providerPaymentRef:null,paidAt:null});
  } finally {globalThis.fetch=old;}
});
test('Mercado Pago refuses competing settlements, unresolved attempts and mismatched bindings', async () => {
  const old=globalThis.fetch;
  try {
    const adapter=new MercadoPagoCheckoutAdapter({register:()=>{}});
    for(const competitor of [mercadoPagoAttempt(2),mercadoPagoAttempt(2,'pending'),
      mercadoPagoAttempt(2,'refunded',{amount_refunded:49.9})]){
      installMercadoPagoSearch([mercadoPagoAttempt(1),competitor]);
      await assert.rejects(()=>adapter.verifyCheckout(mp),/PAYMENT_VERIFICATION_AMBIGUOUS/);
    }
    installMercadoPagoSearch([mercadoPagoAttempt(1),mercadoPagoAttempt(2,'rejected',{external_reference:'foreign'})]);
    await assert.rejects(()=>adapter.verifyCheckout(mp),/PAYMENT_VERIFICATION_MISMATCH/);
    globalThis.fetch=async()=>new Response(JSON.stringify({paging:{total:51},results:[{id:1,external_reference:'charge-b'}]}));
    await assert.rejects(()=>adapter.verifyCheckout(mp),/PAYMENT_VERIFICATION_AMBIGUOUS/);
  } finally {globalThis.fetch=old;}
});
test('Mercado Pago bounds streamed provider responses before reading the complete body', async () => {
  const old=globalThis.fetch;
  let cancelled=false;
  try {
    globalThis.fetch=async()=>new Response(new ReadableStream({
      pull(controller){controller.enqueue(new Uint8Array(33000));},
      cancel(){cancelled=true;},
    }));
    const adapter=new MercadoPagoCheckoutAdapter({register:()=>{}});
    await assert.rejects(()=>adapter.verifyCheckout(mp),/PAYMENT_VERIFICATION_TOO_LARGE/);
    assert.equal(cancelled,true);
  } finally {globalThis.fetch=old;}
});

test('FIN-01: one approved settlement plus explicitly non-captured terminal attempt is reconcilable',async()=>{
  const old=globalThis.fetch;
  try{
    const adapter=new MercadoPagoCheckoutAdapter({register:()=>{}});
    for(const status of ['cancelled','expired']){
      const reads=installMercadoPagoSearch([mercadoPagoAttempt(2,status,{
        captured:false,date_approved:null,amount_refunded:0,transaction_details:{total_paid_amount:0},
      }),mercadoPagoAttempt(1)]);
      const result=await adapter.verifyCheckout(mp);
      assert.equal(result.status,'PAID');
      assert.equal(result.providerPaymentRef,'1');
      assert.deepEqual(result.verifiedUncapturedAttemptRefs,['2']);
      assert.deepEqual(reads,['2','1']);
    }
    for(const mutation of [{captured:true},{captured:undefined},{date_approved:'2026-10-29T16:00:00Z'},
      {date_approved:undefined},{amount_refunded:1},{amount_refunded:undefined},
      {transaction_details:{total_paid_amount:49.9}},{status:'pending'}]){
      installMercadoPagoSearch([mercadoPagoAttempt(1),mercadoPagoAttempt(2,'cancelled',{
        captured:false,date_approved:null,amount_refunded:0,...mutation,
      })]);
      await assert.rejects(adapter.verifyCheckout(mp),/PAYMENT_VERIFICATION_AMBIGUOUS/);
    }
  }finally{globalThis.fetch=old;}
});

test('isolated explicitly uncaptured Mercado Pago attempt never authorizes settlement or reversal of a paid charge',async()=>{
  const old=globalThis.fetch;
  try {
    const adapter=new MercadoPagoCheckoutAdapter({register:()=>{}});
    for(const status of ['cancelled','expired']){
      installMercadoPagoSearch([mercadoPagoAttempt(2,status,{captured:false,date_approved:null,amount_refunded:0,transaction_details:{total_paid_amount:0}})]);
      const result=await adapter.verifyCheckout(mp);
      assert.deepEqual(result,{status:'PENDING',providerPaymentRef:'2',paidAt:null,verifiedUncapturedAttemptRefs:['2']});
    }
  }finally{globalThis.fetch=old;}
});
