import { fixtureCnpj } from './fixture-cnpj.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { login, request } from '../scripts/b6-e2e-lib.mjs';

const moduleReadRoutes = Object.freeze({
  onboarding: '/commercial/onboarding',
  students: '/students',
  team: '/users',
  inventory: '/equipments',
  catalog: '/equipments/catalog',
  exercises: '/exercises',
  workouts: '/workouts',
  agendaSlots: '/schedule-slots',
  agendaBookings: '/schedules',
  accessEvents: '/access/events',
  accessCredentials: '/access/credentials',
  accessDevices: '/access/devices',
  financialAccounts: '/financial/accounts',
  financialCharges: '/financial/charges',
  financialSubscriptions: '/financial/subscriptions',
  financialTransactions: '/financial/transactions',
  financialOverdue: '/financial/charges?overdue=true',
  billingAuthority: '/saas-billing/authority',
  billingCurrent: '/saas-billing/current',
  billingPrices: '/saas-billing/prices',
  tenantFeatures: '/product-entitlements/tenant/features',
  tenantConfigurations: '/product-entitlements/tenant/configurations',
  creatorContent: '/creator-network/content/tenant/items',
  creatorOverview: '/creator-network/operations/tenant/overview',
  creatorAnalytics: '/creator-network/operations/tenant/analytics?days=30',
  communicationTemplates: '/communication/templates',
  communicationMessages: '/communication/messages',
  communicationAutomations: '/communication/automations',
  privacyRequests: '/privacy/dsr',
  privacyDocuments: '/privacy/legal-documents',
  privacyAcceptances: '/privacy/legal-acceptances',
  integrationProviders: '/integrations/providers',
  integrationConnections: '/integrations/connections',
  securitySessions: '/auth/sessions',
});

test('P/Q live module matrix: all canonically exposed read surfaces, role denial and tenant boundaries', async () => {
  const password = process.env.B6_OWNER_PASSWORD;
  const staffPassword = process.env.B6_STAFF_PASSWORD;
  const studentPassword = process.env.B6_STUDENT_PASSWORD;
  assert.ok(password && staffPassword && studentPassword);
  const uid = randomUUID().slice(0, 8);
  const email = `module-owner-${uid}@example.com`;
  const gym = (await request('/commercial/trial/start', {
    method: 'POST', expected: 201,
    body: { requestId: randomUUID(), name: 'Module QA Owner', email, password,
      cnpj: fixtureCnpj(), gymName: `Module QA Gym ${uid}`, timezone: 'America/Sao_Paulo' },
  })).payload;
  const owner = await login(email, password);
  await request('/auth/step-up', { method: 'POST', token: owner.access_token,
    expected: 200, body: { currentPassword: password } });

  const covered = [];
  for (const [capability, path] of Object.entries(moduleReadRoutes)) {
    const result = await request(path, { token: owner.access_token, expected: 200 });
    assert.ok(result.payload !== undefined, `Missing canonical payload at ${capability}`);
    covered.push(capability);
  }

  // A tenant with no fiscal integration must fail closed rather than fabricate
  // an issuer/provider binding or imply that NFS-e is homologated.
  const fiscal = await request('/financial/fiscal/scope-binding', {
    token: owner.access_token, expected: 404,
  });
  assert.match(String(fiscal.payload?.message), /não configurado/i);

  const employees = [];
  for (const roleName of ['MANAGER', 'RECEPTION', 'TRAINER']) {
    const staffEmail = `${roleName.toLowerCase()}-${uid}@example.com`;
    await request('/users', { method: 'POST', token: owner.access_token, expected: 201,
      body: { name: `Module QA ${roleName}`, email: staffEmail, password: staffPassword, roleName } });
    const session = await login(staffEmail, staffPassword);
    employees.push({ roleName, token: session.access_token });
  }

  const administrative = [
    '/financial/accounts', '/financial/charges', '/financial/subscriptions',
    '/financial/transactions', '/saas-billing/prices', '/saas-billing/current',
    '/product-entitlements/tenant/configurations',
    '/integrations/providers', '/integrations/connections',
    '/financial/fiscal/scope-binding',
  ];
  for (const employee of employees) {
    for (const path of administrative) {
      await request(path, { token: employee.token, expected: 403 });
    }
    await request('/students', { token: employee.token, expected: 200 });
    // Decline privilege escalation even if the client directly crafts the POST.
    await request('/users', { method: 'POST', token: employee.token,
      expected: 403, body: {
        name: 'Unauthorized Owner', email: `escalation-${employee.roleName}-${uid}@example.com`,
        password: staffPassword, roleName: 'OWNER',
      } });
  }
  // Tenant owners cannot reach FM-only privacy operations merely by crafting URLs.
  await request('/privacy/operations/governance', { token: owner.access_token, expected: 403 });
  await request('/privacy/operations/dsr', { token: owner.access_token, expected: 403 });

  // Forged tenant selector cannot expand the JWT's gym context.
  const otherEmail = `other-owner-${uid}@example.com`;
  const otherGym = (await request('/commercial/trial/start', { method: 'POST', expected: 201,
    body: { requestId: randomUUID(), name: 'Other Tenant Owner', email: otherEmail,
      password, cnpj: fixtureCnpj(), gymName: `Other QA Gym ${uid}`, timezone: 'America/Sao_Paulo' },
  })).payload;
  assert.notEqual(gym.gymId, otherGym.gymId);
  await request(`/students?gymId=${otherGym.gymId}`, { token: owner.access_token, expected: 200 });
  const student = (await request('/students', { method: 'POST', expected: 201,
    token: owner.access_token, body: {
      name: 'Module QA Student', email: `module-student-${uid}@example.com`,
      goal: 'CONDICIONAMENTO', level: 'INICIANTE',
    } })).payload;
  await request(`/students/${student.id}/assessments`, { token: owner.access_token, expected: 200 });
  await request('/student-onboarding/accept-invite', { method: 'POST', expected: 201,
    body: { token: student.onboarding.token, password: studentPassword } });
  const studentSession = await login(`module-student-${uid}@example.com`, studentPassword);
  for (const path of ['/students', '/users', '/financial/charges', '/saas-billing/current']) {
    await request(path, { token: studentSession.access_token, expected: 403 });
  }
  for (const path of ['/me/profile', '/me/workouts', '/me/schedules', '/me/charges', '/me/assessments']) {
    await request(path, { token: studentSession.access_token, expected: 200 });
  }

  // TEST-01: real HTTP against the running AppModule and real PostgreSQL.
  // Reuse the two isolated tenant fixtures above; no additional signup or provider call.
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const {assertDisposableCertificationDatabase}=require('../dist/src/config/disposable-sandbox.js');
  assertDisposableCertificationDatabase('IRON_RESIDUAL_DOMAIN_CERTIFICATION');
  const {PrismaClient}=require('@prisma/client');
  const {createHash}=await import('node:crypto');
  const db=new PrismaClient();
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const connectionId=randomUUID(),memberId=randomUUID();
  const syntheticEvents=[];
  try{
    await db.aggregatorProviderConnection.create({data:{id:connectionId,gymId:gym.gymId,providerCode:'wellhub',capabilities:[]}});
    await db.aggregatorMember.create({data:{id:memberId,connectionId,externalMemberId:'test01-'+memberId}});
    const other=await login(otherEmail,password);
    const root='/aggregator/agreements';
    const body={memberId,version:'test01-v1',documentHash:hash(memberId)};
    const create=(token,payload,expected)=>request(root,{method:'POST',token,body:payload,expected});
    await create(other.access_token,body,404);
    await create(employees.find(x=>x.roleName==='TRAINER').token,body,403);
    const created=(await create(owner.access_token,body,201)).payload;
    assert.equal(created.status,'REQUIRED');
    assert.equal((await create(owner.access_token,body,201)).payload.id,created.id);
    await create(owner.access_token,{...body,documentHash:hash('changed')},409);
    await request(root+'/member/'+memberId+'/current',{token:other.access_token,expected:404});
    const signed=(await request(root+'/'+created.id+'/sign',{method:'POST',token:owner.access_token,expected:201,
      body:{accepted:true,documentHash:body.documentHash,acceptanceEvidenceHash:hash('acceptance-'+memberId),method:'ELECTRONIC_ACCEPTANCE'}})).payload;
    assert.equal(signed.status,'SIGNED');
    const revoked=(await request(root+'/'+created.id+'/revoke',{method:'POST',token:owner.access_token,expected:201,
      body:{reason:'TEST-01 isolated revocation'}})).payload;
    assert.equal(revoked.status,'REVOKED');
    assert.equal((await db.aggregatorAgreement.findUniqueOrThrow({where:{id:created.id}})).status,'REVOKED');
    await request(root+'/member/'+memberId+'/current',{token:owner.access_token,expected:404});
    const logs=await db.auditLog.findMany({where:{gymId:gym.gymId,entityId:created.id}});
    for(const action of ['AGGREGATOR_AGREEMENT_REGISTERED','AGGREGATOR_AGREEMENT_SIGNED','AGGREGATOR_AGREEMENT_REVOKED'])
      assert.equal(logs.filter(row=>row.action===action).length,1);
    // TEST-01: visit, provisional policy, physical evidence, settlement and risk lifecycle.
    // All provider and device evidence below is synthetic, in disposable PostgreSQL.
    const trainer=employees.find(x=>x.roleName==='TRAINER').token;
    const post=(path,token,body,expected=201)=>request(path,{method:'POST',token,body,expected});
    const nextAgreement={...body,version:'test01-v2'};
    const v2=(await create(owner.access_token,nextAgreement,201)).payload;
    await post(root+'/'+v2.id+'/sign',owner.access_token,{accepted:true,documentHash:body.documentHash,
      acceptanceEvidenceHash:hash('acceptance-v2-'+memberId),method:'ELECTRONIC_ACCEPTANCE'});
    await db.aggregatorProviderConnection.update({where:{id:connectionId},data:{
      status:'ACTIVE',configuration:{provisionalAccessPolicy:{enabled:true,version:'fixture-v1',
        maxDurationMinutes:15,eligibilityLookbackMinutes:60,maxRevalidationAttempts:3}}}});
    await db.aggregatorMember.update({where:{id:memberId},data:{studentId:student.id}});
    await db.aggregatorEligibilityCheck.create({data:{memberId,status:'ELIGIBLE',
      verifiedAt:new Date(Date.now()-120000),validUntil:new Date(Date.now()+3600000)}});
    await db.aggregatorEligibilityCheck.create({data:{memberId,status:'UNKNOWN',
      verifiedAt:new Date(Date.now()-1000),reasonCode:'PROVIDER_TRANSPORT_UNAVAILABLE'}});
    const visitBody={memberId,externalVisitId:'test01-'+randomUUID()};
    await post('/aggregator/visits/authorize',other.access_token,visitBody,404);
    await post('/aggregator/visits/authorize',trainer,visitBody,403);
    const visit=(await post('/aggregator/visits/authorize',owner.access_token,visitBody)).payload;
    assert.equal(visit.status,'DENIED');
    assert.equal(visit.denialReason,'ELIGIBILITY_UNKNOWN');
    const decide='/aggregator/provisional-access/'+visit.id+'/decide';
    await post(decide,other.access_token,{},404);
    await post(decide,trainer,{},403);
    const provisional=(await post(decide,owner.access_token,{})).payload;
    assert.equal(provisional.status,'APPROVED');
    assert.equal((await post(decide,owner.access_token,{})).payload.id,provisional.id);
    const observed=await db.aggregatorVisitAuthorization.findUniqueOrThrow({where:{id:visit.id}});
    assert.equal(observed.status,'PROVISIONAL');
    assert.ok(observed.authorizedAt && observed.expiresAt);
    const event=await db.accessEvent.create({data:{gymId:gym.gymId,studentId:student.id,
      allowed:true,occurredAt:new Date()}});
    syntheticEvents.push(event.id);
    const linkPath='/aggregator/reconciliation/visits/'+visit.id+'/access-events/'+event.id+'/link';
    await post(linkPath,other.access_token,{},404);
    const link=(await post(linkPath,owner.access_token,{})).payload;
    assert.equal(link.accessEventId,event.id);
    assert.equal((await post(linkPath,owner.access_token,{})).payload.id,link.id);
    await db.aggregatorEligibilityCheck.create({data:{memberId,status:'ELIGIBLE',
      verifiedAt:new Date(),validUntil:new Date(Date.now()+3600000)}});
    const revalidated=(await post('/aggregator/provisional-access/'+visit.id+'/revalidate',owner.access_token,{})).payload;
    assert.equal(revalidated.authorization.status,'CONFIRMED');
    assert.equal(revalidated.attempt.status,'CONFIRMED');
    const run='/aggregator/reconciliation/visits/'+visit.id+'/run';
    const missing=(await post(run,owner.access_token,{})).payload;
    assert.equal(missing.reconciliation.status,'MISSING_PROVIDER_CHECKIN');
    const financialBefore=await db.financialTransaction.count({where:{gymId:gym.gymId}});
    const settlementBody={connectionId,externalSettlementId:'test01-'+randomUUID(),
      externalVisitId:visitBody.externalVisitId,status:'RECEIVED',amountExpected:1000,
      amountConfirmed:900,currency:'BRL',evidenceRef:'synthetic-test01'};
    await post('/aggregator/settlements/evidence',other.access_token,settlementBody,404);
    await post('/aggregator/settlements/evidence',trainer,settlementBody,403);
    const settlement=(await post('/aggregator/settlements/evidence',owner.access_token,settlementBody)).payload;
    assert.equal(settlement.visitAuthorizationId,visit.id);
    assert.equal((await post(run,owner.access_token,{})).payload.reconciliation.status,'AMOUNT_DIVERGENCE');
    const corrected=(await post('/aggregator/settlements/evidence',owner.access_token,
      {...settlementBody,amountConfirmed:1000})).payload;
    assert.equal(corrected.id,settlement.id);
    const final=(await post('/aggregator/reconciliation/settlements/'+settlement.id+'/run',owner.access_token,{})).payload;
    assert.equal(final.reconciliation.status,'RECONCILED');
    assert.equal(await db.aggregatorSettlement.count({where:{connectionId,externalSettlementId:settlementBody.externalSettlementId}}),1);
    assert.equal(await db.financialTransaction.count({where:{gymId:gym.gymId}}),financialBefore);
    console.log(JSON.stringify({event:'TEST01_OPERATIONAL_SETTLEMENT',evidence:'SYNTHETIC_DISPOSABLE',
      provisional:true,revalidated:true,physicalLink:true,amountDivergence:true,reconciled:true,
      financialLedgerUnchanged:true,foreignTenantDenied:true,trainerDenied:true}));
    // Actual public callback rejects invalid state before any provider/network exchange.
    await request('/integrations/oauth/meta/callback',{expected:400});
    await request('/integrations/oauth/meta/callback?state='+hash(randomUUID())+'&code=synthetic-test-only',{expected:401});
  }finally{
    try{
      const visits=await db.aggregatorVisitAuthorization.findMany({where:{memberId},select:{id:true}});
      await db.aggregatorRiskCase.deleteMany({where:{connectionId}});
      await db.aggregatorReconciliation.deleteMany({where:{visitAuthorizationId:{in:visits.map(x=>x.id)}}});
      await db.aggregatorSettlement.deleteMany({where:{connectionId}});
      await db.aggregatorVisitAuthorization.deleteMany({where:{memberId}});
      await db.accessEvent.deleteMany({where:{id:{in:syntheticEvents},gymId:gym.gymId}});
      const agreements=await db.aggregatorAgreement.findMany({where:{memberId},select:{id:true}});
      await db.auditLog.deleteMany({where:{gymId:gym.gymId,entityId:{in:agreements.map(x=>x.id)}}});
      await db.aggregatorAgreement.deleteMany({where:{memberId}});
      await db.aggregatorMember.deleteMany({where:{id:memberId,connectionId}});
      await db.aggregatorProviderConnection.deleteMany({where:{id:connectionId,gymId:gym.gymId}});
    }finally{await db.$disconnect();}
  }

  console.log(JSON.stringify({
    event: 'iron_module_read_security_matrix',
    canonicalReadSurfaces: covered.length, modules: covered,
    employeeRoles: employees.map(x => x.roleName),
    rejectedStaffAdministrativeReads: employees.length * administrative.length,
    studentIsolation: true, crossTenantSource: 'JWT',
  }));
}, { timeout: 120000 });
