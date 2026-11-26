import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [command,ironSite,fmSite]=process.argv.slice(2);
const {IRON_FOUR_TIER_OFFERS: offers}=await import(pathToFileURL(resolve(command,'src/domain/billing/iron-four-tier-offers.ts')).href);
const {tiers}=JSON.parse(readFileSync('config/commercial/iron-four-tiers-2026.candidate.json','utf8'));
const sites=[resolve(ironSite,'index.html'),resolve(fmSite,'docs/produtos/iron-fit.html')];
assert.equal(tiers.length,4);
assert.equal(offers.length,8);
const pages=sites.map(path=>readFileSync(path,'utf8'));
for (const tier of tiers) {
  for (const [interval,sku,amount,unit] of [
    ['monthly',tier.commercialMonthlyCode,tier.monthlyBRLMinor,'mês'],
    ['yearly',tier.commercialYearlyCode,tier.annualBRLMinor,'ano'],
  ]) {
    const matched=offers.filter(o=>o.commercialPlanCode===sku && o.ironPlanCode===tier.code &&
      o.ironPlanVersion===1 && o.interval===interval && o.amountMinor===amount);
    assert.equal(matched.length,1,sku);
    for (const page of pages) {
      const title='<h3>'+tier.name+'</h3>';
      const card=page.split(title)[1]?.split('<h3>')[0];
      assert.ok(card?.includes('R$ '+(amount/100).toLocaleString('pt-BR')+'/'+unit),sku+' preço divergente');
      assert.ok(card.includes('https://app.ironfitcore.com.br/'),sku+' acesso à academia ausente');
      assert.doesNotMatch(card,/href=["']https:\/\/pay\.cakto\.com\.br\//);
    }
    console.log(sku,interval,amount,'BRL minor units');
  }
}
