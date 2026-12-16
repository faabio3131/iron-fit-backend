import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {assertDisposableCertificationDatabase}=require('../dist/src/config/disposable-sandbox.js');
assertDisposableCertificationDatabase('IRON_RESIDUAL_DOMAIN_CERTIFICATION');
const {PrismaClient}=require('@prisma/client');
const {AuditService}=require('../dist/src/common/audit/audit.service.js');
const {IntegrationOAuthCoreService}=require('../dist/src/modules/integrations/integration-oauth-core.service.js');
const {AggregatorAgreementsService}=require('../dist/src/modules/aggregator/agreements/aggregator-agreements.service.js');
const {ContentCatalogService}=require('../dist/src/modules/creator-network/content-catalog.service.js');
const db=new PrismaClient();
const audit=new AuditService(db);
const hash=value=>createHash('sha256').update(value).digest('hex');
const ids={a:randomUUID(),b:randomUUID(),user:randomUUID(),session:randomUUID(),membership:randomUUID(),
  app:randomUUID(),connection:randomUUID(),foreignConnection:randomUUID(),agg:randomUUID(),member:randomUUID(),
  holder:randomUUID(),grant:randomUUID(),version:randomUUID()};
const gyms=[ids.a,ids.b], connections=[ids.app,ids.connection,ids.foreignConnection];
const future=()=>new Date(Date.now()+60*60*1000);
const past=()=>new Date(Date.now()-60*1000);
test.before(async()=>{
  await db.gym.createMany({data:gyms.map(id=>({id,slug:'test01-'+id,name:'Isolated TEST-01 fixture'}))});
  await db.user.create({data:{id:ids.user,email:ids.user+'@example.invalid',name:'Fixture',passwordHash:hash(ids.user)}});
  const role=await db.role.upsert({where:{name:'OWNER'},create:{name:'OWNER'},update:{}});
  await db.userRole.create({data:{id:ids.membership,userId:ids.user,roleId:role.id,gymId:ids.a,active:true}});
  await db.session.create({data:{id:ids.session,userId:ids.user,refreshTokenHash:hash(ids.session),expiresAt:future(),absoluteExpiresAt:future()}});
  await db.integrationConnection.createMany({data:[
    {id:ids.app,scope:'GLOBAL',providerCode:'meta',environment:'HOMOLOG',authModel:'OAUTH2',status:'ACTIVE',
      capabilities:['meta.whatsapp'],secretReference:'isv_'+hash(ids.app).slice(0,43),secretVersion:1,secretRotatedAt:past()},
    {id:ids.connection,scope:'TENANT',gymId:ids.a,providerCode:'meta',environment:'HOMOLOG',authModel:'OAUTH2',
      status:'PENDING',capabilities:['meta.whatsapp']},
    {id:ids.foreignConnection,scope:'TENANT',gymId:ids.b,providerCode:'meta',environment:'HOMOLOG',authModel:'OAUTH2',
      status:'PENDING',capabilities:['meta.whatsapp']},
  ]});
  await db.aggregatorProviderConnection.create({data:{id:ids.agg,gymId:ids.a,providerCode:'wellhub',capabilities:[]}});
  await db.aggregatorMember.create({data:{id:ids.member,connectionId:ids.agg,externalMemberId:'fixture-'+ids.member}});
  await db.creatorRightsHolder.create({data:{id:ids.holder,scope:'TENANT',gymId:ids.a,kind:'TENANT',legalName:'Fixture owner',fingerprint:hash(ids.holder)}});
  await db.creatorRightsGrant.create({data:{id:ids.grant,scope:'TENANT',gymId:ids.a,relationKind:'TENANT_OWNED'}});
  await db.creatorRightsGrantVersion.create({data:{id:ids.version,grantId:ids.grant,version:1,rightsHolderId:ids.holder,
    basisKind:'OWNERSHIP_ATTESTATION',status:'ACTIVE',usageScopes:['EXERCISE'],deliveryScopes:['TENANT'],territories:['BR'],
    validFrom:past(),validUntil:future(),evidenceReference:'fixture-reference',evidenceSha256:hash(ids.version),
    fingerprint:hash('rights-'+ids.version)}});
});
test.after(async()=>{
  try {
    await db.auditLog.deleteMany({where:{gymId:{in:gyms}}});
    await db.creatorContent.deleteMany({where:{gymId:{in:gyms},rightsGrantId:ids.grant}});
    await db.creatorRightsGrantVersion.deleteMany({where:{id:ids.version,grantId:ids.grant}});
    await db.creatorRightsGrant.deleteMany({where:{id:ids.grant,gymId:ids.a}});
    await db.creatorRightsHolder.deleteMany({where:{id:ids.holder,gymId:ids.a}});
    await db.aggregatorAgreement.deleteMany({where:{memberId:ids.member}});
    await db.aggregatorMember.deleteMany({where:{id:ids.member,connectionId:ids.agg}});
    await db.aggregatorProviderConnection.deleteMany({where:{id:ids.agg,gymId:ids.a}});
    await db.integrationOAuthAuthorizationAttempt.deleteMany({where:{connectionId:{in:connections}}});
    await db.integrationConnection.deleteMany({where:{id:{in:connections}}});
    await db.session.deleteMany({where:{id:ids.session,userId:ids.user}});
    await db.userRole.deleteMany({where:{id:ids.membership,userId:ids.user}});
    await db.user.deleteMany({where:{id:ids.user}});
    await db.gym.deleteMany({where:{id:{in:gyms}}});
  } finally { await db.$disconnect(); }
});

test('OAuth callback uses real durable state, tenant owner authority and exactly-one concurrent claim',async()=>{
  // Callback phase only: no live provider, credential, token exchange or vault access.
  const svc=new IntegrationOAuthCoreService(db,{}, {}, {current:()=> 'HOMOLOG'}, {}, audit, {
    getSecret:async()=>assert.fail('PKCE NONE fixture must not access vault'),
  });
  async function attempt(connectionId){
    const state=hash(randomUUID());
    const row=await db.integrationOAuthAuthorizationAttempt.create({data:{
      connectionId,appConnectionId:ids.app,providerCode:'meta',environment:'HOMOLOG',
      userId:ids.user,sessionId:ids.session,stateHash:hash(state),
      redirectUri:'https://iron.example.invalid/callback',capabilities:['meta.whatsapp'],
      scopes:['fixture.scope'],pkceMode:'NONE',expiresAt:future(),
    }});
    return {state,row};
  }
  const foreign=await attempt(ids.foreignConnection);
  await assert.rejects(svc.claimCallback('meta',foreign.state,'fixture-code'),e=>e.getStatus()===401);
  assert.equal((await db.integrationOAuthAuthorizationAttempt.findUniqueOrThrow({where:{id:foreign.row.id}})).consumedAt,null);
  const revoked=await attempt(ids.connection);
  await db.userRole.update({where:{id:ids.membership},data:{active:false}});
  await assert.rejects(svc.claimCallback('meta',revoked.state,'fixture-code'),e=>e.getStatus()===401);
  assert.equal((await db.integrationOAuthAuthorizationAttempt.findUniqueOrThrow({where:{id:revoked.row.id}})).consumedAt,null);
  await db.userRole.update({where:{id:ids.membership},data:{active:true}});
  const disabled=await attempt(ids.connection);
  await db.user.update({where:{id:ids.user},data:{active:false}});
  await assert.rejects(svc.claimCallback('meta',disabled.state,'fixture-code'),e=>e.getStatus()===401);
  await db.user.update({where:{id:ids.user},data:{active:true}});
  const valid=await attempt(ids.connection);
  const results=await Promise.allSettled([
    svc.claimCallback('meta',valid.state,'fixture-code-one'),
    svc.claimCallback('meta',valid.state,'fixture-code-two'),
  ]);
  const winners=results.filter(r=>r.status==='fulfilled');
  assert.equal(winners.length,1);
  assert.equal(winners[0].value.gymId,ids.a);
  assert.equal(winners[0].value.authorizationCode.toJSON(),'[REDACTED]');
  assert.ok((await db.integrationOAuthAuthorizationAttempt.findUniqueOrThrow({where:{id:valid.row.id}})).consumedAt);
  const logs=await db.auditLog.findMany({where:{gymId:ids.a,entityId:valid.row.id,action:'INTEGRATION_OAUTH_CALLBACK_CLAIMED'}});
  assert.equal(logs.length,1);
  assert.equal(JSON.stringify(logs).includes(valid.state),false);
});

test('aggregator agreement registration is idempotent and isolated, supersedes older version durably',async()=>{
  const svc=new AggregatorAgreementsService(db,audit);
  const first={memberId:ids.member,version:'1',documentHash:hash('fixture-agreement-one')};
  await assert.rejects(svc.register(first,ids.b),e=>e.getStatus()===404);
  const registered=await svc.register(first,ids.a);
  const replay=await svc.register(first,ids.a);
  assert.equal(registered.id,replay.id);
  assert.equal(registered.status,'REQUIRED');
  await assert.rejects(svc.register({...first,documentHash:hash('different')},ids.a),e=>e.getStatus()===409);
  const next=await svc.register({...first,version:'2',documentHash:hash('fixture-agreement-two')},ids.a);
  assert.equal(next.status,'REQUIRED');
  assert.equal((await db.aggregatorAgreement.findUniqueOrThrow({where:{id:registered.id}})).status,'SUPERSEDED');
  assert.equal(await db.aggregatorAgreement.count({where:{memberId:ids.member}}),2);
  assert.equal(await db.auditLog.count({where:{gymId:ids.a,action:'AGGREGATOR_AGREEMENT_REGISTERED',entityId:{in:[registered.id,next.id]}}}),2);
  assert.equal(await db.auditLog.count({where:{gymId:ids.b,action:'AGGREGATOR_AGREEMENT_REGISTERED'}}),0);
});

test('creator catalog rejects foreign grant and non-effective rights, idempotently persists canonical tenant content',async()=>{
  const svc=new ContentCatalogService(db,audit);
  const a={scope:'TENANT',gymId:ids.a},b={scope:'TENANT',gymId:ids.b};
  const dto={canonicalKey:'fixture-'+ids.grant,title:'Fixture content',relationKind:'TENANT_OWNED',rightsGrantId:ids.grant};
  await assert.rejects(svc.create(b,dto),e=>e.getStatus()===404);
  const item=await svc.create(a,dto);
  const replay=await svc.create(a,dto);
  assert.equal(item.id,replay.id);
  await assert.rejects(svc.findOne(b,item.id),e=>e.getStatus()===404);
  assert.equal((await svc.findAll(b)).some(row=>row.id===item.id),false);
  await db.creatorRightsGrantVersion.update({where:{id:ids.version},data:{status:'REVOKED'}});
  await assert.rejects(svc.create(a,{...dto,canonicalKey:dto.canonicalKey+'-revoked'}),e=>e.getStatus()===409);
  assert.equal(await db.creatorContent.count({where:{rightsGrantId:ids.grant}}),1);
  assert.equal(await db.auditLog.count({where:{gymId:ids.a,entityId:item.id,action:'CONTENT_CATALOG_ITEM_REGISTERED'}}),1);
});


test('TEST-01 real HTTP OAuth callback, canonical provider adapter, encrypted vault and PostgreSQL; external exchange fixture only',async()=>{
  const {mkdtemp,mkdir,writeFile,readFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {randomBytes}=await import('node:crypto');
  const {Module}=require('@nestjs/common');
  const {NestFactory}=require('@nestjs/core');
  const {IntegrationOAuthCallbackController}=require('../dist/src/modules/integrations/integration-oauth-callback.controller.js');
  const {IntegrationOAuthProviderService}=require('../dist/src/modules/integrations/integration-oauth-provider.service.js');
  const {IntegrationOAuthProviderAdapterRegistry}=require('../dist/src/modules/integrations/integration-oauth-provider-adapters.js');
  const {LocalEncryptedIntegrationSecretVaultAdapter}=require('../dist/src/modules/integrations/secrets/local/local-encrypted-integration-secret-vault.adapter.js');
  const root=await mkdtemp(join(tmpdir(),'iron-test01-oauth-'));
  let app;
  try{
    const directory=join(root,'records'),masterKeyFile=join(root,'key');
    await mkdir(directory,{mode:0o700});
    await writeFile(masterKeyFile,randomBytes(32).toString('base64'),{mode:0o600});
    const vault=new LocalEncryptedIntegrationSecretVaultAdapter({requireSettings:()=>({directory,masterKeyFile})});
    const global=await db.integrationConnection.findUniqueOrThrow({where:{id:ids.app}});
    const clientSecret='synthetic-client-'+randomUUID(),accessToken='synthetic-access-'+randomUUID();
    await vault.putSecret({reference:global.secretReference,value:clientSecret});
    await db.integrationConnection.update({where:{id:ids.app},data:{publicConfiguration:{
      clientId:'test01-client',exchangeEndpoint:'https://graph.facebook.com/v22.0/oauth/access_token'
    }}});
    let exchanges=0;
    const adapters=new IntegrationOAuthProviderAdapterRegistry({postForm:async(endpoint,body)=>{
      exchanges++;
      assert.equal(endpoint,'https://graph.facebook.com/v22.0/oauth/access_token');
      assert.equal(body.client_secret,clientSecret);
      assert.equal(body.code,'test01-code');
      return {status:200,payload:{access_token:accessToken,token_type:'Bearer',expires_in:3600,scope:'fixture.scope'}};
    }});
    const core=new IntegrationOAuthCoreService(db,{}, {}, {current:()=> 'HOMOLOG'}, {}, audit,vault);
    const service=new IntegrationOAuthProviderService(db,core,adapters,audit,vault);
    class HttpFixtureModule{}
    Module({controllers:[IntegrationOAuthCallbackController],providers:[{provide:IntegrationOAuthProviderService,useValue:service}]})(HttpFixtureModule);
    app=await NestFactory.create(HttpFixtureModule,{logger:false,abortOnError:false});
    await app.listen(0,'127.0.0.1');
    const base=await app.getUrl();
    const attempt=async(connectionId,expiresAt=future())=>{
      const state=hash(randomUUID());
      const row=await db.integrationOAuthAuthorizationAttempt.create({data:{connectionId,appConnectionId:ids.app,
        providerCode:'meta',environment:'HOMOLOG',userId:ids.user,sessionId:ids.session,stateHash:hash(state),
        redirectUri:'https://iron.example.invalid/callback',capabilities:['meta.whatsapp'],scopes:['fixture.scope'],
        pkceMode:'NONE',expiresAt}});
      return {state,id:row.id};
    };
    const request=state=>fetch(base+'/integrations/oauth/meta/callback?'+new URLSearchParams({state,code:'test01-code'}),{redirect:'error'});
    assert.equal((await fetch(base+'/integrations/oauth/meta/callback')).status,400);
    const foreign=await attempt(ids.foreignConnection);
    assert.equal((await request(foreign.state)).status,401);
    const expired=await attempt(ids.connection,past());
    assert.equal((await request(expired.state)).status,401);
    const revoked=await attempt(ids.connection);
    await db.userRole.update({where:{id:ids.membership},data:{active:false}});
    try{assert.equal((await request(revoked.state)).status,401);}finally{
      await db.userRole.update({where:{id:ids.membership},data:{active:true}});
    }
    assert.equal(exchanges,0);
    const valid=await attempt(ids.connection);
    const res=await request(valid.state),result=await res.json();
    assert.equal(res.status,200);
    assert.equal(result.connected,true);
    assert.equal(result.connectionId,ids.connection);
    assert.equal(JSON.stringify(result).includes(accessToken),false);
    const connection=await db.integrationConnection.findUniqueOrThrow({where:{id:ids.connection}});
    assert.equal(connection.status,'ACTIVE');
    assert.equal(connection.oauthAppConnectionId,ids.app);
    const physical=await vault.getSecret(connection.secretReference);
    assert.equal(JSON.parse(physical.value).accessToken,accessToken);
    assert.equal((await readFile(join(directory,connection.secretReference+'.json'),'utf8')).includes(accessToken),false);
    assert.equal((await request(valid.state)).status,401);
    assert.equal(exchanges,1);
    const logs=await db.auditLog.findMany({where:{gymId:ids.a,action:'INTEGRATION_OAUTH_CONNECTED',entityId:ids.connection}});
    assert.equal(logs.length,1);
    assert.equal(JSON.stringify(logs).includes(accessToken),false);
    assert.equal((await db.integrationConnection.findUniqueOrThrow({where:{id:ids.foreignConnection}})).status,'PENDING');
  }finally{try{await app?.close();}finally{await rm(root,{recursive:true,force:true});}}
});
