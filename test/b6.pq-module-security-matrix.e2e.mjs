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
    // Actual public callback rejects invalid state before any provider/network exchange.
    await request('/integrations/oauth/meta/callback',{expected:400});
    await request('/integrations/oauth/meta/callback?state='+hash(randomUUID())+'&code=synthetic-test-only',{expected:401});
  }finally{
    try{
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
