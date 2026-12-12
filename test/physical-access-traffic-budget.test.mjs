import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { of, throwError, Subject, firstValueFrom } = require('rxjs');
const { validateSync } = require('class-validator');
const { PhysicalAccessTrafficBudget, PhysicalAccessTrafficInterceptor, physicalAccessSource, PHYSICAL_ACCESS_BUDGET: policy } = require('../dist/src/modules/access/physical-access-traffic.interceptor.js');
const { ScanDto } = require('../dist/src/modules/access/dto/scan.dto.js');
const { GatewayIdentifyDto, GatewayPassageDto } = require('../dist/src/modules/access/dto/physical-gateway.dto.js');
const { INTERCEPTORS_METADATA } = require('@nestjs/common/constants');
const { AccessController } = require('../dist/src/modules/access/access.controller.js');
const { PhysicalGatewayController } = require('../dist/src/modules/access/hardware/physical-gateway.controller.js');

test('all six device HTTP routes use the same admission interceptor', () => {
  for (const [controller, methods] of [[AccessController,['scan']], [PhysicalGatewayController,['check','identify','claim','ack','passage']]]) {
    for (const method of methods) assert.ok(Reflect.getMetadata(INTERCEPTORS_METADATA, controller.prototype[method]).includes(PhysicalAccessTrafficInterceptor), method);
  }
  assert.equal(Reflect.getMetadata(INTERCEPTORS_METADATA, PhysicalGatewayController.prototype.listAttempts), undefined);
});
test('admission limits rate, per-IP/global concurrency, and restores capacity without double release', () => {
  const b = new PhysicalAccessTrafficBudget();
  const held = Array.from({ length: policy.ipConcurrent }, () => b.tryEnter('192.0.2.1', 1));
  assert.ok(held.every(Boolean));
  assert.equal(b.tryEnter('::ffff:192.0.2.1', 1), null);
  const more = Array.from({ length: policy.globalConcurrent - held.length }, (_,i) => b.tryEnter('198.51.100.'+(i+1), 1));
  assert.ok(more.every(Boolean));
  assert.equal(b.tryEnter('203.0.113.1', 1), null);
  held[0](); held[0]();
  assert.equal(typeof b.tryEnter('192.0.2.1', 1), 'function');
  assert.equal(b.tryEnter('203.0.113.1', 1), null);
  held.slice(1).forEach(release => release()); more.forEach(release => release());
  const burst = new PhysicalAccessTrafficBudget();
  for (let i = 0; i < policy.ipBurst; i++) burst.tryEnter('192.0.2.2', 10)();
  assert.equal(burst.tryEnter('192.0.2.2', 10), null);
  assert.equal(typeof burst.tryEnter('192.0.2.2', 60), 'function');
});
test('spoofed addresses share unknown bucket; bounded map recycles only replenished inactive buckets', () => {
  assert.equal(physicalAccessSource('::ffff:c000:201'), '192.0.2.1');
  assert.equal(physicalAccessSource('2001:0db8:0000:0000:0000:0000:0000:0001'), '2001:db8:0:0::/64');
  assert.equal(physicalAccessSource('not-an-ip'), 'unknown');
  assert.equal(physicalAccessSource('fe80::1%eth0'), 'unknown');
  const b = new PhysicalAccessTrafficBudget();
  for (let i = 0; i < policy.maxIpBuckets; i++) {
    const release=b.tryEnter('2001:db8:'+(i+1).toString(16)+'::1', i*13);
    assert.equal(typeof release, 'function'); release();
  }
  const end=policy.maxIpBuckets*13+100;
  const throttled='2001:db8:'+policy.maxIpBuckets.toString(16)+'::1';
  for(let i=0;i<policy.ipBurst;i++) {
    const release=b.tryEnter(throttled,end);
    assert.equal(typeof release,'function');release();
  }
  assert.equal(b.tryEnter(throttled,end),null);
  const held=b.tryEnter('2001:db8:2::1',end);
  assert.equal(typeof held,'function');
  const fresh=b.tryEnter('2001:db8:ffff::1',end);
  assert.equal(typeof fresh,'function');fresh();
  // Recycling must not erase the active slot or reset the depleted bucket.
  assert.equal(b.sources.size,policy.maxIpBuckets);
  assert.equal(b.sources.get('2001:db8:2:0::/64').active,1);
  assert.equal(b.tryEnter(throttled,end),null);
  held();
  const recovered=b.tryEnter(throttled,end+policy.idleMs+policy.sweepMs);
  assert.equal(typeof recovered,'function');recovered();
});
test('interceptor rejects before handler, releases on error/completion and never trusts forwarding headers', async () => {
  const budget=new PhysicalAccessTrafficBudget(), interceptor=new PhysicalAccessTrafficInterceptor(budget);
  const held=[], subscriptions=[], responses=[];
  const context={switchToHttp:()=>({
    getRequest:()=>({ip:'192.0.2.5',headers:{'x-forwarded-for':'198.51.100.100'}}),
    getResponse:()=>({setHeader:(key,value)=>responses.push([key,value])}),
  })};
  for(let i=0;i<policy.ipConcurrent;i++){
    const subject=new Subject();held.push(subject);
    subscriptions.push(interceptor.intercept(context,{handle:()=>subject}).subscribe());
  }
  let called=false;
  await assert.rejects(firstValueFrom(interceptor.intercept(context,{handle:()=>{called=true;return of('invalid')}})),e=>e.getStatus()===429);
  assert.equal(called,false); assert.deepEqual(responses,[['Retry-After','1']]);
  held[0].complete();
  await assert.rejects(firstValueFrom(interceptor.intercept(context,{handle:()=>throwError(()=>Error('fixture'))})),/fixture/);
  assert.equal(await firstValueFrom(interceptor.intercept(context,{handle:()=>of('ok')})),'ok');
  held.forEach(subject=>subject.complete()); subscriptions.forEach(s=>s.unsubscribe());
});
test('device DTOs bound attacker-controlled values without rejecting canonical fixture',()=>{
  const input={deviceId:'e5f2fa2e-5291-40ad-90af-b38edbec7940',deviceToken:'d'.repeat(43),nonce:'n'.repeat(32),qrToken:'a'.repeat(48),timestamp:Date.now()};
  assert.deepEqual(validateSync(Object.assign(new ScanDto(),input)),[]);
  assert.deepEqual(validateSync(Object.assign(new GatewayIdentifyDto(),input,{direction:'ENTRY'})),[]);
  for(const [key,value] of [['qrToken','a'.repeat(513)],['deviceToken','d'.repeat(129)],['nonce','n'.repeat(129)]]){
    assert.ok(validateSync(Object.assign(new ScanDto(),input,{[key]:value})).some(error=>error.property===key));
  }
  assert.ok(validateSync(Object.assign(new GatewayPassageDto(),input,{authorizationId:'a',vendorEventId:'x',occurredAt:new Date().toISOString(),outcome:'CONFIRMED',signature:'a'.repeat(65)})).some(error=>error.property==='signature'));
});


test('D-01 IPv6 /64 rotating hosts share one rate bucket; distinct prefixes retain capacity',()=>{
  const b=new PhysicalAccessTrafficBudget();
  for(let i=1;i<=policy.ipBurst;i++){
    const release=b.tryEnter('2001:db8:abcd:1::'+i.toString(16),10);
    assert.equal(typeof release,'function');release();
  }
  assert.equal(b.tryEnter('2001:db8:abcd:1:ffff::abcd',10),null);
  const other=b.tryEnter('2001:db8:abcd:2::1',10);assert.equal(typeof other,'function');other();
  assert.equal(physicalAccessSource('::ffff:c000:201'),'192.0.2.1');
});
