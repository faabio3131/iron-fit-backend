import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const { of, from, throwError, Subject, firstValueFrom } = require('rxjs');
const { validateSync } = require('class-validator');
const { PhysicalAccessTrafficBudget, PhysicalAccessTrafficInterceptor, physicalAccessSource, withAuthenticatedPhysicalWork, PHYSICAL_ACCESS_BUDGET: policy, PHYSICAL_AUTHENTICATED_WORK_BUDGET: workPolicy } = require('../dist/src/modules/access/physical-access-traffic.interceptor.js');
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

const { AccessService } = require('../dist/src/modules/access/access.service.js');
const { PhysicalGatewayService } = require('../dist/src/modules/access/hardware/physical-gateway.service.js');
const httpContext=(ip='192.0.2.44')=>({switchToHttp:()=>({
  getRequest:()=>({ip,headers:{}}),getResponse:()=>({setHeader:()=>{}}),
})});

test('authentication and verified work have disjoint bounded pools, without increasing the former 24-slot ceiling',()=>{
  const b=new PhysicalAccessTrafficBudget(),auth=[],work=[];
  assert.equal(policy.globalConcurrent+workPolicy.globalConcurrent,24);
  for(let i=0;i<policy.globalConcurrent;i++)auth.push(b.tryEnter('198.51.100.'+(i+1),10));
  assert.ok(auth.every(Boolean));
  assert.equal(b.tryEnter('203.0.113.1',10),null);
  for(let i=0;i<workPolicy.globalConcurrent;i++)work.push(b.tryEnterAuthenticated('verified-'+i,10));
  assert.ok(work.every(Boolean));
  assert.equal(b.tryEnterAuthenticated('another-verified',10),null);
  auth.forEach(r=>r());work.forEach(r=>r());
});

test('promotion releases preflight capacity, while cancellation cannot release actual work early',async()=>{
  const b=new PhysicalAccessTrafficBudget(),i=new PhysicalAccessTrafficInterceptor(b);
  let finish;
  let entered;
  const enteredPromise=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{finish=resolve;});
  const sub=i.intercept(httpContext(),{handle:()=>from(withAuthenticatedPhysicalWork('verified-device',async()=>{
    entered();await pending;return true;
  }))}).subscribe();
  await enteredPromise;
  const preflight=Array.from({length:policy.ipConcurrent},()=>b.tryEnter('192.0.2.44'));
  assert.ok(preflight.every(Boolean));preflight.forEach(r=>r());
  sub.unsubscribe();
  const same=Array.from({length:workPolicy.ipConcurrent-1},()=>b.tryEnterAuthenticated('verified-device'));
  assert.ok(same.every(Boolean));assert.equal(b.tryEnterAuthenticated('verified-device'),null);
  finish();await new Promise(resolve=>setImmediate(resolve));
  const released=b.tryEnterAuthenticated('verified-device');assert.equal(typeof released,'function');released();same.forEach(r=>r());
});

test('scan never promotes a claimed device; verified scan is refused before transaction if work pool is full',async()=>{
  const b=new PhysicalAccessTrafficBudget(),i=new PhysicalAccessTrafficInterceptor(b),calls=[];
  const input={deviceId:'claimed',deviceToken:'fixture-token',qrToken:'fixture-qr',nonce:'nonce',timestamp:Date.now()};
  const tokenHash=createHash('sha256').update(input.deviceToken).digest('hex');
  let active=false;
  const service=new AccessService({accessDevice:{findUnique:async()=>{calls.push('lookup');return {id:'verified',active,deviceTokenHash:tokenHash};}},
    $transaction:async()=>assert.fail('transaction must not begin without a work lease')});
  b.tryEnterAuthenticated=(id)=>{calls.push('work:'+id);return null;};
  const invoke=()=>firstValueFrom(i.intercept(httpContext(),{handle:()=>from(service.scan(input))}));
  assert.equal((await invoke()).allowed,false);assert.deepEqual(calls,['lookup']);
  calls.length=0;active=true;
  await assert.rejects(invoke(),e=>e.getStatus()===429);
  assert.deepEqual(calls,['lookup','work:verified']);
});

test('gateway promotion occurs only after valid current credential and before nonce writes',async()=>{
  const b=new PhysicalAccessTrafficBudget(),i=new PhysicalAccessTrafficInterceptor(b),calls=[];
  const input={deviceId:'claimed',deviceToken:'fixture-token',nonce:'nonce',timestamp:Date.now()};
  let valid=false;
  const tokenHash=createHash('sha256').update(input.deviceToken).digest('hex');
  const svc=new PhysicalGatewayService({accessDevice:{findFirst:async()=>{calls.push('lookup');return {
    id:'verified',gymId:'tenant',manufacturer:'TOPDATA',deviceTokenHash:valid?tokenHash:'0'.repeat(64),
    active:true,model:'fixture',firmwareVersion:'fixture',certificationStatus:'PRODUCTION_HOMOLOGATED',certificationRef:'fixture',
  };}},accessScanNonce:{deleteMany:async()=>assert.fail('nonce must not be written without a work lease')}},{});
  b.tryEnterAuthenticated=(id)=>{calls.push('work:'+id);return null;};
  const invoke=()=>firstValueFrom(i.intercept(httpContext(),{handle:()=>from(svc.check(input))}));
  await assert.rejects(invoke(),e=>e.getStatus()===401);assert.deepEqual(calls,['lookup']);
  calls.length=0;valid=true;
  await assert.rejects(invoke(),e=>e.getStatus()===429);assert.deepEqual(calls,['lookup','work:verified']);
});
