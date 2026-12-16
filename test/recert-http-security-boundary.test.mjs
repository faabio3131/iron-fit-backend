import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {requireHttpsProviderUrl,requireEvolutionProviderUrl,requireEvolutionWebhookUrl,requireOAuthProviderEndpoint,
  isPublicProviderAddress,publicProviderLookup,readProviderResponse,ProviderResponseTooLarge}=require('../dist/src/common/security/provider-http-boundary.js');
const {HttpAdmissionBudget,HTTP_ADMISSION_POLICY:p,createHttpAdmissionMiddleware,isDirectInternalPeer,hasForwardingHeaders}=require('../dist/src/common/security/http-admission.js');
const {StudentsController}=require('../dist/src/modules/students/students.controller.js');
const {IntegrationOAuthHttpTransport,MetaOAuthProviderAdapter,GoogleOAuthProviderAdapter}=require('../dist/src/modules/integrations/integration-oauth-provider-adapters.js');
const {IntegrationSecretValue}=require('../dist/src/modules/integrations/secrets/integration-secret-vault.port.js');
const {StripeCheckoutAdapter}=require('../dist/src/modules/financial/stripe-checkout.adapter.js');
const {ResendEmailAdapter}=require('../dist/src/modules/transactional-email/resend-email.adapter.js');

test('provider URL rejects local aliases, normalized IP literals and credentials; callback is an exact FM URL',()=>{
  for(const url of ['https://127.0.0.1','https://2130706433','https://0x7f000001','https://[::1]','https://169.254.169.254',
    'https://localhost','https://svc.internal','https://metadata.google.internal','https://user:pass@public.example.com',
    'http://public.example.com','https://public.example.com/?next=private','https://public.example.com.']){
    assert.throws(()=>requireHttpsProviderUrl(url),undefined,url);
  }
  const origin='https://evolution.example.com';
  assert.equal(requireEvolutionProviderUrl(origin,{IRON_EVOLUTION_ALLOWED_ORIGIN:origin}).origin,origin);
  assert.throws(()=>requireEvolutionProviderUrl('https://other.example.com',{IRON_EVOLUTION_ALLOWED_ORIGIN:origin}));
  const callback='https://api.ironfitcore.com.br/api/v1/webhooks/evolution';
  assert.equal(requireEvolutionWebhookUrl(callback,{IRON_EVOLUTION_ALLOWED_WEBHOOK_URL:callback}).href,callback);
  for(const url of ['https://other.example.com/api/v1/webhooks/evolution',callback+'/other',callback+'?token=x']){
    assert.throws(()=>requireEvolutionWebhookUrl(url,{IRON_EVOLUTION_ALLOWED_WEBHOOK_URL:callback}));
  }
  assert.throws(()=>requireEvolutionWebhookUrl(callback,{}));
});
test('socket DNS lookup denies a mixed public/private result, maps and metadata addresses without second lookup',async()=>{
  for(const address of ['127.0.0.1','10.0.0.1','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','::1','::ffff:8.8.8.8','fe80::1','fd00::1','2001:db8::1','2002::1'])
    assert.equal(isPublicProviderAddress(address),false,address);
  assert.equal(isPublicProviderAddress('8.8.8.8'),true);
  assert.equal(isPublicProviderAddress('2606:4700::1'),true);
  let calls=0;
  const resolve=(addresses,all)=>new Promise((yes,no)=>publicProviderLookup('provider.example.com',{all},(error,...result)=>error?no(error):yes(result),
    (_host,opts,callback)=>{calls++;assert.equal(opts.all,true);callback(null,addresses);}));
  await assert.rejects(resolve([{address:'8.8.8.8',family:4},{address:'127.0.0.1',family:4}],true),/DNS_EGRESS_DENIED/);
  assert.deepEqual(await resolve([{address:'8.8.8.8',family:4}],false),['8.8.8.8',4]);
  assert.equal(calls,2);
});
test('OAuth adapters and direct transport deny wrong provider/endpoint before any secret leaves the process',async()=>{
  const denied=['https://oauth2.googleapis.com/token','https://evil.example.com/v23.0/oauth/access_token','https://graph.facebook.com/v23.0/me'];
  for(const url of denied)assert.throws(()=>requireOAuthProviderEndpoint(url,'meta','exchange'));
  assert.equal(requireOAuthProviderEndpoint('https://oauth2.googleapis.com/token','google','exchange'),'https://oauth2.googleapis.com/token');
  assert.throws(()=>requireOAuthProviderEndpoint('https://accounts.google.com/o/oauth2/v2/auth','meta','authorize'));
  const http={postForm:async()=>assert.fail('secret crossed untrusted endpoint')};
  const input={configuration:{clientId:'fixture',exchangeEndpoint:'https://evil.example.com/token',authorizationParams:{access_type:'offline'}},
    clientSecret:new IntegrationSecretValue('fixture-only'),authorizationCode:new IntegrationSecretValue('code'),redirectUri:'https://api.ironfitcore.com.br/callback',requestedScopes:[],pkceVerifier:null};
  for(const adapter of [new MetaOAuthProviderAdapter(http),new GoogleOAuthProviderAdapter(http)])await assert.rejects(adapter.exchange(input),/OAUTH_PROVIDER_ENDPOINT_NOT_AUTHORIZED/);
  const transport=new IntegrationOAuthHttpTransport();transport.sendProvider=async()=>assert.fail('network');
  await assert.rejects(transport.postForm('https://evil.example.com/token',{client_secret:'fixture'}),/endpoint não autorizado/);
});
test('ingress bounds sensitive requests by trusted IP and normalizes IPv4-mapped equivalents',()=>{
  const b=new HttpAdmissionBudget();
  for(let i=0;i<p.authBurst;i++)assert.equal(b.allow('192.0.2.5',true,0),true);
  assert.equal(b.allow('::ffff:192.0.2.5',true,0),false);
  assert.equal(b.allow('192.0.2.5',false,0),true);
  assert.equal(b.allow('192.0.2.5',true,500),true);
  let next=0,status=0;
  const middleware=createHttpAdmissionMiddleware(b);
  // Use deterministic refusal budget: middleware does not read spoofed headers.
  const stub={allow:(ip,sensitive)=>{assert.equal(ip,'192.0.2.5');assert.equal(sensitive,true);return false;}};
  createHttpAdmissionMiddleware(stub)({ip:'192.0.2.5',method:'POST',path:'/api/v1/auth/mfa/confirm',headers:{'x-forwarded-for':'8.8.8.8'}},
    {setHeader:(k,v)=>{assert.equal(k,'Retry-After');assert.equal(v,'1');},status:n=>{status=n;return {json:()=>{}}}},()=>next++);
  assert.equal(status,429);assert.equal(next,0);assert.equal(typeof middleware,'function');
});
test('ingress global and map bounds cannot be bypassed by rotating IPs',()=>{
  const b=new HttpAdmissionBudget();
  for(let i=0;i<p.generalGlobalBurst;i++)assert.equal(b.allow('2001:db8:'+(i+1).toString(16)+'::1',false,0),true);
  assert.equal(b.allow('2001:db8:ffff::1',false,0),false);
  const c=new HttpAdmissionBudget();
  for(let i=0;i<p.maxSources;i++)assert.equal(c.allow('2001:db8:'+(i+1).toString(16)+'::1',false,i*4),true);
  assert.equal(c.allow('2001:db8:ffff::1',false,p.maxSources*4+1000),true);
  assert.equal(c.sources.size,p.maxSources);
});
test('students controller never invokes a service without an explicit active tenant',()=>{
  const svc=new Proxy({}, {get:()=>()=>assert.fail('service reached without tenant')});
  const c=new StudentsController(svc);
  for(const user of [{id:'admin',roles:['SUPER_ADMIN']},{id:'admin',activeGymId:'',gymId:'fallback'},{},null,undefined]){
    for(const call of [()=>c.findAll(user),()=>c.findOne('a',user),()=>c.create({},user),
      ()=>c.getWorkoutExecutions('a',user),()=>c.reissueAccessInvite('a',user),()=>c.updateConsents('a',{},user)])
      assert.throws(call,error=>error.getStatus()===403);
  }
});
test('Stripe, Resend and OAuth stop oversized chunked responses before buffering all bytes',async()=>{
  const stream=()=>{let n=0;return new Response(new ReadableStream({pull(c){c.enqueue(new Uint8Array(32768));if(++n===8)c.close();}}));};
  await assert.rejects(readProviderResponse(stream(),65536),ProviderResponseTooLarge);
  const old=globalThis.fetch;
  try{
    globalThis.fetch=async()=>stream();
    const stripe=new StripeCheckoutAdapter({});
    await assert.rejects(stripe.createCheckout({currency:'BRL',amount:100,requestId:'11111111-1111-4111-8111-111111111111',chargeId:'charge',
      publicConfiguration:{successUrl:'https://academy.example.com/success',cancelUrl:'https://academy.example.com/cancel'},credential:new IntegrationSecretValue('fixture')}),/STRIPE_RESPONSE_TOO_LARGE/);
    const resend=new ResendEmailAdapter({});
    await assert.rejects(resend.receipt('id',new IntegrationSecretValue('fixture')),/EMAIL_RECEIPT_INVALID/);
    const oauth=new IntegrationOAuthHttpTransport();oauth.sendProvider=async()=>stream();
    await assert.rejects(oauth.postForm('https://oauth2.googleapis.com/token',{}),/limite seguro/);
  }finally{globalThis.fetch=old;}
});

test('students controller scopes service calls by authenticated active gym, never DTO gym',()=>{
  const calls=[];
  const c=new StudentsController({create:(...args)=>calls.push(args),findAll:(...args)=>calls.push(args)});
  const user={id:'owner',activeGymId:'active',gymId:'original',roles:['OWNER']};
  const dto={gymId:'other'};
  c.create(dto,user);c.findAll(user);
  assert.deepEqual(calls,[[dto,'active','owner'],['active',true]]);
});

test('HTTP ingress groups rotating IPv6 hosts in the same /64, including auth',()=>{
  const b=new HttpAdmissionBudget();
  for(let i=0;i<p.authBurst;i++)assert.equal(b.allow('2001:db8:abcd:1::'+(i+1).toString(16),true,0),true);
  assert.equal(b.allow('2001:db8:abcd:1:ffff::1',true,0),false);
  assert.equal(b.allow('2001:db8:abcd:2::1',true,0),true);
  for(let i=p.authBurst;i<p.ipBurst;i++)assert.equal(b.allow('2001:db8:abcd:1::'+(i+1).toString(16),false,0),true);
  assert.equal(b.allow('2001:db8:abcd:1:ffff::2',false,0),false);
});

test('HTTP ingress reserves bounded auth and health capacity without increasing the hard global ceiling',()=>{
  assert.equal(p.generalGlobalBurst+p.authGlobalBurst+p.healthGlobalBurst,p.globalBurst);
  assert.equal(p.generalGlobalPerSecond+p.authGlobalPerSecond+p.healthGlobalPerSecond,p.globalPerSecond);
  const b=new HttpAdmissionBudget();
  for(let i=0;i<p.generalGlobalBurst;i++)assert.equal(b.allow('2001:db8:'+ (i+1).toString(16)+'::1',false,0),true);
  assert.equal(b.allow('198.51.100.1',false,0),false);
  for(let i=0;i<p.authGlobalBurst;i++)assert.equal(b.allow('2001:db9:'+ (i+1).toString(16)+'::1',true,0),true);
  assert.equal(b.allow('198.51.100.2',true,0),false);
  for(let i=0;i<p.healthGlobalBurst;i++)assert.equal(b.allow('2001:dba:'+ (i+1).toString(16)+'::1',false,0,true),true);
  assert.equal(b.allow('198.51.100.3',false,0,true),false);
  assert.equal(b.allow('198.51.100.3',false,0),false);
});

test('only exact read-only health routes receive the reserved health class',()=>{
  const calls=[];
  const middleware=createHttpAdmissionMiddleware({allow:(_ip,sensitive,_now,health)=>{calls.push({sensitive,health});return true;}});
  for(const [method,path] of [['GET','/api/v1/health/ready'],['HEAD','/api/v1/health'],['POST','/api/v1/health'],['GET','/api/v1/health/other'],['POST','/api/v1/auth/login']]){
    middleware({method,path,ip:'192.0.2.1'},{},()=>{});
  }
  assert.deepEqual(calls,[{sensitive:false,health:true},{sensitive:false,health:true},{sensitive:false,health:false},{sensitive:false,health:false},{sensitive:true,health:false}]);
});


test('Q readiness baseline fits its reserved global budget after unrelated traffic',()=>{
  const b=new HttpAdmissionBudget();
  for(let i=0;i<p.generalGlobalBurst;i++)assert.equal(b.allow('2001:db8:'+(i+1).toString(16)+'::1',false,0),true);
  for(let i=0;i<81;i++)assert.equal(b.allow('192.0.2.80',false,0,true),true);
  assert.equal(b.allow('192.0.2.80',true,0),true);
});

test('NOVO-BE-01: one origin flooding health cannot starve the readiness probe',()=>{
  const b=new HttpAdmissionBudget();
  let probes=0,admitted=0,attacker=0;
  for(let t=0;t<60_000;t+=10){
    if(b.allow('203.0.113.7',false,t,true))attacker++;
    if(t%4000===0){probes++;if(b.allow('127.0.0.1',false,t+1,true))admitted++;}
  }
  assert.equal(admitted,probes);
  assert.ok(attacker<=p.healthIpBurst+60*p.healthIpPerSecond+1,String(attacker));
});

test('NOVO-BE-01-R: many public origins flooding health cannot starve the internal deploy probe',()=>{
  for(const origins of [5,20]){
    const b=new HttpAdmissionBudget();
    let probes=0,admitted=0;
    for(let t=0;t<120_000;t+=10){
      for(let i=0;i<origins;i++)b.allow('203.0.113.'+(i+1),false,t,true);
      if(t%1000===0){probes++;if(b.allow('127.0.0.1',false,t+1,true,true))admitted++;}
    }
    assert.equal(admitted,probes,String(origins));
  }
});

test('internal probe class requires a direct loopback/private peer that was not forwarded',()=>{
  assert.equal(isDirectInternalPeer('127.0.0.1','127.0.0.1'),true);
  assert.equal(isDirectInternalPeer('::ffff:172.18.0.1','172.18.0.1'),true);
  assert.equal(isDirectInternalPeer('::1','::1'),true);
  assert.equal(isDirectInternalPeer('203.0.113.9','172.18.0.1'),false); // forwarded public client
  assert.equal(isDirectInternalPeer('203.0.113.9','203.0.113.9'),false); // direct public peer
  assert.equal(isDirectInternalPeer(undefined,'127.0.0.1'),false);
  const seen=[];
  const middleware=createHttpAdmissionMiddleware({allow:(...args)=>{seen.push(args[4]);return true;}});
  middleware({method:'GET',path:'/api/v1/health/ready',ip:'172.18.0.1',socket:{remoteAddress:'172.18.0.1'}},{},()=>{});
  middleware({method:'GET',path:'/api/v1/health/ready',ip:'198.51.100.4',socket:{remoteAddress:'172.18.0.1'}},{},()=>{});
  middleware({method:'GET',path:'/api/v1/students',ip:'127.0.0.1',socket:{remoteAddress:'127.0.0.1'}},{},()=>{});
  // Proxy in front with trust proxy off (TRUST_PROXY_HOPS=0): req.ip equals the
  // proxy peer, but any forwarding header keeps it out of the reserved pool.
  middleware({method:'GET',path:'/api/v1/health/ready',ip:'172.18.0.1',socket:{remoteAddress:'172.18.0.1'},headers:{'x-forwarded-for':'198.51.100.4'}},{},()=>{});
  middleware({method:'GET',path:'/api/v1/health/ready',ip:'127.0.0.1',socket:{remoteAddress:'127.0.0.1'},headers:{forwarded:'for=198.51.100.4'}},{},()=>{});
  middleware({method:'GET',path:'/api/v1/health/ready',ip:'127.0.0.1',socket:{remoteAddress:'127.0.0.1'},headers:{'x-real-ip':'198.51.100.4'}},{},()=>{});
  middleware({method:'GET',path:'/api/v1/health/ready',ip:'127.0.0.1',socket:{remoteAddress:'127.0.0.1'},headers:{host:'127.0.0.1:3333'}},{},()=>{});
  assert.deepEqual(seen,[true,false,false,false,false,false,true]);
  assert.equal(hasForwardingHeaders({'x-forwarded-for':''}),false);
  assert.equal(hasForwardingHeaders(undefined),false);
});

test('relayed public flood with trust proxy off cannot spend the internal probe reserve',async()=>{
  const express=require('express');
  const app=express();app.set('trust proxy',false);
  const b=new HttpAdmissionBudget();let reserveUses=0;
  const allow=b.allow.bind(b);
  b.allow=(ip,s,n,h,internal)=>{if(internal)reserveUses++;return allow(ip,s,n,h,internal);};
  app.use(createHttpAdmissionMiddleware(b));
  app.get('/api/v1/health/ready',(_q,r)=>r.json({ok:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const url=`http://127.0.0.1:${server.address().port}/api/v1/health/ready`;
  try{
    for(let i=0;i<20;i++)await fetch(url,{headers:{'x-forwarded-for':'203.0.113.'+(i+1)}});
    assert.equal(reserveUses,0);
    const probe=await fetch(url);
    assert.equal(probe.status,200);
    assert.equal(reserveUses,1);
  }finally{server.close();}
});

test('internal probe reserve does not grant public or non-health traffic extra capacity',()=>{
  const b=new HttpAdmissionBudget();
  let forged=0;
  for(let i=0;i<500;i++)if(b.allow('203.0.113.50',false,0,true,false))forged++;
  assert.equal(forged,p.healthIpBurst);
  let general=0;
  for(let i=0;i<500;i++)if(b.allow('127.0.0.1',false,0,false,true))general++;
  assert.equal(general,p.ipBurst);
});
