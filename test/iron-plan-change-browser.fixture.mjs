// Historical simulator only; not rule #317 production certification.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
const { chromium } = createRequire('/tmp/iron-browser-qa/package.json')('playwright-core');

async function until(label, read, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await read();
    if (result) return result;
    await pause(350);
  }
  throw Error('Timed out waiting for ' + label);
}

export async function certifyOwnerChange({db,tenantId,productId,gymId,sourceId,customerId,gatewayId,email,plans,license,direction}) {
  const local = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.CI,'true');
  assert.ok(['localhost','127.0.0.1'].includes(local.hostname) && local.pathname === '/fmcc_cross_ci');
  const start='IRON_START_M_2026', growth='IRON_GROWTH_M_2026';
  const downgrade = direction === 'downgrade';
  const sourceMinor = downgrade ? 29700 : 14700;
  const targetMinor = downgrade ? 14700 : 29700;
  const sourceOffer = downgrade ? 'growth' : 'start';
  const initialPlan = plans[downgrade ? 1 : 0].planCode;
  const finalPlan = plans[downgrade ? 0 : 1].planCode;
  const token=randomUUID()+randomUUID(), originPayment=randomUUID(), providerSub=randomUUID();
  const mid=new Date(Date.now()+120000).toISOString();
  const due=new Date(Date.parse(mid)+15*86400000).toISOString();
  let clock=mid, authorized=false, nextCycle=due, acceptedAt=mid, confirmedExpiry=null;
  const mappings=[start,growth].map((commercialPlanCode,i)=>({commercialPlanCode,ironPlanCode:plans[i].planCode,
    ironPlanVersion:plans[i].version,revision:i+1,effectiveFrom:new Date().toISOString()}));
  const config={ironCommercialPlanMappings:{schemaVersion:'iron.commercial-plan-mappings.v1',mappings}};
  await db.query("INSERT INTO fmcc_source_definition(tenant_id,product_id,name,source_type,authoritative_domain,sync_mode,secret_ref,config) VALUES($1,$2,'IRON FIT CORE Commercial','iron-commercial-v1','commercial','pull','env:FMCC_IRON_CONTROL_PLANE_TOKEN',$3)",[tenantId,productId,config]);
  await db.query("INSERT INTO fmcc_billing_product_plan(tenant_id,product_id,plan_code,name,interval,amount_minor,status) VALUES($1,$2,$3,'Growth','monthly',29700,'active')",[tenantId,productId,growth]);
  if (downgrade) await db.query("UPDATE fmcc_billing_subscription SET plan_code=$4 WHERE tenant_id=$1 AND product_id=$2 AND customer_id=$3",[tenantId,productId,customerId,growth]);
  const original=(await db.query("INSERT INTO fmcc_billing_invoice(tenant_id,product_id,customer_id,subscription_id,gateway_account_id,amount_minor,status) SELECT $1,$2,$3,id,$4,$5,'paid' FROM fmcc_billing_subscription WHERE tenant_id=$1 AND product_id=$2 AND customer_id=$3 RETURNING id",[tenantId,productId,customerId,gatewayId,sourceMinor])).rows[0].id;
  await db.query("INSERT INTO fmcc_billing_provider_payment(tenant_id,invoice_id,gateway_account_id,external_payment_id,status) VALUES($1,$2,$3,$4,'received')",[tenantId,original,gatewayId,originPayment]);
  await db.query("INSERT INTO fmcc_billing_gateway_event(tenant_id,gateway_account_id,external_event_id,status,event_type,external_payment_id,external_reference) VALUES($1,$2,$3,'processed','payment_confirmed',$4,$5)",[tenantId,gatewayId,randomUUID(),originPayment,original]);
  // Independent provider ledger. Both old and new schedules would be collected if replacement left both active.
  await db.query('CREATE TABLE IF NOT EXISTS qa_iron_schedule(gym uuid, subscription uuid, due timestamptz, amount int, PRIMARY KEY(gym,subscription,due))');
  await db.query('CREATE TABLE IF NOT EXISTS qa_iron_charge(LIKE qa_iron_schedule INCLUDING ALL, payment uuid DEFAULT gen_random_uuid())');
  await db.query('INSERT INTO qa_iron_schedule VALUES($1,$2,$3,$4)',[gymId,sourceId,due,sourceMinor]);
  const billDue=()=>db.query('INSERT INTO qa_iron_charge(gym,subscription,due,amount) SELECT * FROM qa_iron_schedule WHERE due <= $1 AND gym=$2 ON CONFLICT DO NOTHING',[clock,gymId]);
  const server=createServer(async(req,res)=>{
    try {
      const path=req.url;
      let value;
      if(path==='/public_api/token/') value={access_token:token,token_type:'Bearer',expires_in:3600};
      else if(path.startsWith('/public_api/')) {
        assert.equal(req.headers.authorization,'Bearer '+token);
        if(path==='/public_api/orders/'+originPayment+'/') value={id:originPayment,sck:original,type:'subscription',offer_type:'main',currency:'BRL',product:{id:'qa_'+sourceOffer},subscription:providerSub};
        else if(path==='/public_api/subscriptions/'+providerSub+'/') value={id:providerSub,parent_order:originPayment,product:'qa_'+sourceOffer,offer:'offer_'+sourceOffer,status:'active',next_payment_date:nextCycle};
        else throw Error('Unexpected provider path');
      } else {
        assert.equal(req.headers.authorization,'Bearer '+token);
        let raw=''; for await(const chunk of req) raw+=chunk;
        const {tenantId:t,productId:p,body:b}=JSON.parse(raw);
        assert.equal(t,tenantId); assert.equal(p,productId);
        if(path==='/clock') value=clock;
        else {
          const change=b.change??b;
          assert.equal(change.gymId,gymId);
          if(path==='/authorization') value=authorized?{gymId,targetSubscriptionId:change.targetSubscriptionId,reference:'qa-consent',amountMinor:targetMinor,currency:'BRL',interval:'monthly',firstChargeAt:nextCycle,acceptedAt}:null;
          else if(path==='/payment') {
            const paid=(await db.query("SELECT p.external_payment_id,i.amount_minor FROM fmcc_billing_provider_payment p JOIN fmcc_billing_invoice i ON i.tenant_id=p.tenant_id AND i.id=p.invoice_id AND i.gateway_account_id=p.gateway_account_id WHERE i.tenant_id=$1 AND i.product_id=$2 AND i.customer_id=$3 AND i.id=$4 AND i.status='paid' AND p.status='received'",[tenantId,productId,customerId,b.id])).rows[0];
            value=paid?{id:paid.external_payment_id,gymId,invoiceId:b.id,amountMinor:Number(paid.amount_minor),currency:'BRL',status:'paid',paidAt:mid}:null;
            if (!value && confirmedExpiry?.invoiceId === b.id) value=confirmedExpiry;
          } else if(path==='/replace') {
            if(b.allowSwitch) await db.query('UPDATE qa_iron_schedule SET subscription=$4,amount=$5 WHERE gym=$1 AND subscription=$2 AND due=$3',[gymId,sourceId,due,change.targetSubscriptionId,targetMinor]);
            const rows=await db.query('SELECT subscription FROM qa_iron_schedule WHERE gym=$1 AND due=$2',[gymId,due]);
            if (rows.rowCount !== 1 || rows.rows[0].subscription !== change.targetSubscriptionId) {
              res.writeHead(409,{'content-type':'application/json'}).end(JSON.stringify({code:'iron.change_renewal_reconciliation_required'}));
              return;
            }
            value=true;
          } else if(path==='/renewal') {
            const row=(await db.query('SELECT * FROM qa_iron_charge WHERE gym=$1 AND subscription=$2 AND due=$3',[gymId,change.targetSubscriptionId,due])).rows[0];
            value=row?{gymId,subscriptionId:row.subscription,paymentId:row.payment,amountMinor:row.amount,currency:'BRL',periodStart:due,paidAt:due}:null;
          } else throw Error('Unexpected operation');
        }
      }
      res.setHeader('content-type','application/json'); res.end(JSON.stringify(value));
    } catch(e) { console.error('Fixture rejected request',req.url,e.message); res.writeHead(409).end(); }
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(18462,'127.0.0.1',ok));
  const offers=[start,growth].map((planCode,i)=>({planCode,offerId:i?'offer_growth':'offer_start',productId:i?'qa_growth':'qa_start',
    amountMinor:i?29700:14700,interval:'month',checkoutUrl:'https://pay.cakto.com.br/'+(i?'offer_growth':'offer_start')}));
  const command=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-H','127.0.0.1','-p','18461'],{
    stdio:['ignore','inherit','inherit'],detached:true,env:{...process.env,NODE_ENV:'development',NEXT_TELEMETRY_DISABLED:'1',
      NODE_OPTIONS:'--require='+resolve('../test/iron-commerce-loopback.cjs'),FMCC_IRON_PLAN_CHANGE_MODE:'sandbox',FMCC_IRON_DIFFERENCE_CHANGE_SANDBOX:'true',
      FMCC_IRON_SANDBOX_PROVIDER_TOKEN:token,FMCC_IRON_BILLING_TENANT_ID:tenantId,FMCC_IRON_PRODUCT_ID:productId,
      FMCC_IRON_COMMERCE_S2S_TOKEN:process.env.IRON_FMCC_COMMERCE_TOKEN,FMCC_IRON_CONTROL_PLANE_URL:'https://api.ironfitcore.com.br/api/v1/control-plane/fmcc',
      FMCC_CAKTO_WEBHOOK_SECRET:randomUUID(),FMCC_CAKTO_READ_CLIENT_ID:'ci-read-client',FMCC_CAKTO_READ_CLIENT_SECRET:randomUUID(),FMCC_CAKTO_CHECKOUTS_JSON:JSON.stringify(offers)}});
  let browser;
  try {
    const headers={authorization:'Bearer '+process.env.IRON_FMCC_COMMERCE_TOKEN};
    await until('Command catalog',async()=>{
      const r=await fetch('http://127.0.0.1:18461/api/internal/iron/commerce/checkout',{headers}).catch(()=>null);
      return r?.ok && (await r.json()).plans.some(x=>x.planCode===growth);
    },120000);
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox']});
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:18081');
    await page.getByTestId('login-email').fill(email);
    await page.getByTestId('login-password').fill(process.env.B6_OWNER_PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('nav-saasBilling').click();
    await page.getByTestId('admin-password-input').fill(process.env.B6_OWNER_PASSWORD);
    await page.getByTestId('admin-step-up-submit').click();
    await page.getByText('Ver condições da troca',{exact:true}).click();
    await page.getByText(downgrade ? /plano atual continua até a renovação.*147,00/ : /Diferença de.*150,00.*297,00/).waitFor();
    await mkdir('../iron-owner-change-evidence',{recursive:true});
    await page.getByText('Solicitar troca de plano',{exact:true}).scrollIntoViewIfNeeded();
    await page.screenshot({path:'../iron-owner-change-evidence/'+direction+'-condicoes.png'});
    await page.getByText('Solicitar troca de plano',{exact:true}).click();
    await page.getByText(/nova recorrência aguarda autorização/).waitFor();
    const request=(await db.query('SELECT * FROM fmcc_iron_plan_change_request WHERE tenant_id=$1 AND product_id=$2 AND gym_id=$3',[tenantId,productId,gymId])).rows;
    assert.equal(request.length,1);
    const id=request[0].id;
    const status=async()=>(await db.query('SELECT status,last_error FROM fmcc_iron_plan_change_request WHERE id=$1',[id])).rows[0];
    const waitStatus=name=>until(name,async()=>{const r=await status();assert.equal(r.last_error,null);return r.status===name;});
    const invoice=async()=>(await db.query('SELECT amount_minor,status FROM fmcc_billing_invoice WHERE id=$1',[id])).rows;
    assert.deepEqual(await invoice(),[]);
    const activeContract = async () => (await db.query(
      "SELECT plan_code,paid_through FROM fmcc_billing_subscription WHERE tenant_id=$1 AND product_id=$2 AND customer_id=$3 AND status='active'",
      [tenantId,productId,customerId])).rows;
    const before = await activeContract();
    assert.deepEqual(before.map(s => s.plan_code),[downgrade ? growth : start]);
    authorized=true; clock=new Date(Date.parse(mid)+61000).toISOString();
    if (!downgrade) {
      await waitStatus('awaiting_difference');
      assert.deepEqual(await invoice(),[{amount_minor:'15000',status:'pending'}]);
      assert.deepEqual(await license(),[plans[0].planCode]);
      if (direction === 'expired') {
        async function submitFromBilling() {
          await page.getByTestId('nav-overview').click();
          await page.getByTestId('nav-saasBilling').click();
          await page.getByText('Ver condições da troca',{exact:true}).click();
          const reply=page.waitForResponse(r=>r.url().endsWith('/commercial/billing/plan-change') && r.request().method()==='POST' && !!r.request().postDataJSON()?.termsHash);
          await page.getByText('Solicitar troca de plano',{exact:true}).click();
          return await reply;
        }
        const readRequest=async requestId=>(await db.query('SELECT status,last_error FROM fmcc_iron_plan_change_request WHERE id=$1',[requestId])).rows[0];
        const requests=async()=>(await db.query('SELECT id,renewal_at FROM fmcc_iron_plan_change_request WHERE tenant_id=$1 AND product_id=$2 AND gym_id=$3',[tenantId,productId,gymId])).rows;
        async function unchangedPlan() {
          assert.deepEqual(await license(),[initialPlan]);
          assert.deepEqual(await activeContract(),before);
          assert.deepEqual((await db.query('SELECT subscription FROM qa_iron_schedule WHERE gym=$1',[gymId])).rows,[{subscription:sourceId}]);
        }
        clock=due;
        await waitStatus('awaiting_late_settlement');
        confirmedExpiry={id:randomUUID(),invoiceId:id,gymId,amountMinor:15000,currency:'BRL',status:'expired_unpaid',paidAt:null};
        clock=new Date(Date.parse(due)+86400000).toISOString();
        await waitStatus('expired');
        const replay=await submitFromBilling();
        assert.equal((await replay.json()).status,'expired');
        await page.getByText(/A solicitação venceu/).waitFor();
        nextCycle=new Date(Date.parse(due)+31*86400000).toISOString();
        authorized=false;
        const retry=await submitFromBilling();
        assert.ok(retry.ok());
        const receipt=await retry.json();
        assert.notEqual(receipt.requestId,id);
        assert.equal(receipt.status,'awaiting_authorization');
        await page.getByText(/nova recorrência aguarda autorização/).waitFor();
        const rows=await requests();
        assert.equal(rows.length,2);
        assert.equal(rows.find(row=>row.id===receipt.requestId).renewal_at.toISOString(),nextCycle);
        await unchangedPlan();
        const expired={direction:'expired',status:'expired',browser:'Chromium',nextRequestHttp:retry.status(),requests:rows.length,license:initialPlan};
        await writeFile('../iron-owner-change-evidence/expired-result.json',JSON.stringify(expired,null,2));
        console.log(JSON.stringify(expired));

        // The same owner authorizes the new cycle; its invoice receives no definitive settlement.
        acceptedAt=clock;
        authorized=true;
        clock=new Date(Date.parse(clock)+61000).toISOString();
        const secondStatus=async expected=>(await readRequest(receipt.requestId)).status===expected;
        await until('second invoice',()=>secondStatus('awaiting_difference'));
        const secondInvoice=await db.query('SELECT amount_minor,status FROM fmcc_billing_invoice WHERE id=$1',[receipt.requestId]);
        assert.deepEqual(secondInvoice.rows,[{amount_minor:'15000',status:'pending'}]);
        clock=nextCycle;
        await until('late settlement',()=>secondStatus('awaiting_late_settlement'));
        clock=new Date(Date.parse(nextCycle)+86400000).toISOString();
        await until('reconciliation',()=>secondStatus('reconciliation_required'));
        assert.equal((await readRequest(receipt.requestId)).last_error,'iron.change_late_settlement_review');
        const uncertainReceipt=await submitFromBilling();
        assert.equal((await uncertainReceipt.json()).status,'reconciliation_required');
        await page.getByText(/Troca em conciliação financeira/).waitFor();
        nextCycle=new Date(Date.parse(nextCycle)+28*86400000).toISOString();
        const blocked=await submitFromBilling();
        assert.equal(blocked.status(),409);
        await page.getByText(/Não foi possível confirmar as condições/).waitFor();
        assert.equal((await requests()).length,2);
        await unchangedPlan();
        const uncertain={direction:'uncertain',status:'reconciliation_required',browser:'Chromium',nextRequestHttp:blocked.status(),requests:2,license:initialPlan};
        await writeFile('../iron-owner-change-evidence/uncertain-result.json',JSON.stringify(uncertain,null,2));
        console.log(JSON.stringify(uncertain));
        return;
      }
      await db.query("WITH paid AS (UPDATE fmcc_billing_invoice SET status='paid' WHERE id=$1 RETURNING tenant_id,id,gateway_account_id) INSERT INTO fmcc_billing_provider_payment(tenant_id,invoice_id,gateway_account_id,external_payment_id,status) SELECT tenant_id,id,gateway_account_id,$2,'received' FROM paid",[id,randomUUID()]);
      clock=new Date(Date.parse(mid)+123000).toISOString();
    }
    await waitStatus('renewal_scheduled');
    assert.deepEqual(await license(),[downgrade ? initialPlan : finalPlan]);
    if (!downgrade) {
      // Change the source mapping between settlement and renewal. Replays must keep the accepted version.
      const nextMappings = mappings.map(m => m.commercialPlanCode === growth ? {...m,ironPlanVersion:m.ironPlanVersion+1} : m);
      await db.query("UPDATE fmcc_source_definition SET config=$3 WHERE tenant_id=$1 AND product_id=$2 AND name='IRON FIT CORE Commercial'",
        [tenantId,productId,{ironCommercialPlanMappings:{schemaVersion:'iron.commercial-plan-mappings.v1',mappings:nextMappings}}]);
    }
    const scheduled = await activeContract();
    assert.deepEqual(scheduled,[{plan_code:growth,paid_through:before[0].paid_through}]);
    if (downgrade) {
      assert.deepEqual(await invoice(),[]);
      clock=due;
      await waitStatus('awaiting_renewal');
      assert.deepEqual(await license(),[initialPlan]);
    }
    clock=due; await billDue(); await billDue();
    // If the worker observed the due time before settlement, allow its scheduled retry.
    clock=new Date(Date.parse(due)+121000).toISOString();
    await waitStatus('completed');
    assert.deepEqual((await db.query('SELECT subscription,amount FROM qa_iron_charge WHERE gym=$1',[gymId])).rows,[{subscription:request[0].target_subscription_id,amount:targetMinor}]);
    assert.deepEqual(await license(),[finalPlan]);
    // Replay settlement on the Command side as well as at the provider.
    await db.query("UPDATE fmcc_iron_plan_change_request SET status='awaiting_renewal',next_attempt_at=renewal_at WHERE id=$1",[id]);
    await waitStatus('completed');
    const contracts = await activeContract();
    const canonical = await db.query(`SELECT i.amount_minor,i.currency,i.status,p.status AS payment_status,
        i.period_end=s.paid_through AS period_matches,
        i.period_end=(($4::timestamptz AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC' AS correct_cycle,
        p.external_payment_id=q.payment::text AS payment_matches
      FROM fmcc_billing_invoice i JOIN fmcc_billing_subscription s ON s.id=i.subscription_id
      LEFT JOIN fmcc_billing_provider_payment p ON p.tenant_id=i.tenant_id AND p.invoice_id=i.id
      LEFT JOIN qa_iron_charge q ON q.gym=$5 AND q.due=$4
      WHERE i.tenant_id=$1 AND i.product_id=$2 AND i.customer_id=$3 AND i.period_end IS NOT NULL`,
      [tenantId,productId,customerId,due,gymId]);
    assert.deepEqual(contracts.map(s=>s.plan_code),[downgrade ? start : growth]);
    assert.deepEqual(canonical.rows,[{amount_minor:String(targetMinor),currency:'BRL',status:'paid',payment_status:'received',
      period_matches:true,correct_cycle:true,payment_matches:true}]);
    const evidence={commandPlan:contracts[0].plan_code,commandRenewalInvoices:canonical.rowCount,
      commandPaidThrough:contracts[0].paid_through,settlementReplay:'verified',browser:'Chromium',command:'Next.js Node instrumentation',provider:'loopback fixture',direction,beforePayment:initialPlan,
      invoicedDifferenceMinor:downgrade?0:15000,afterPayment:finalPlan,renewals:1,renewalAmountMinor:targetMinor,oldPlanRenewals:0,status:'completed'};
    await writeFile('../iron-owner-change-evidence/'+(downgrade?'downgrade-result.json':'result.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence));
  } finally {
    await browser?.close();
    try { process.kill(-command.pid,'SIGTERM'); } catch {}
    if (command.exitCode===null && command.signalCode===null) await new Promise(ok=>command.once('exit',ok));
    server.closeAllConnections(); await new Promise(ok=>server.close(ok));
  }
}
