import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
require('reflect-metadata');
const {GUARDS_METADATA}=require('@nestjs/common/constants');
const {GlobalCatalogMutationGuard}=require('../dist/src/modules/product-entitlements/global-catalog-mutation.guard.js');
const {StepUpService}=require('../dist/src/modules/auth/step-up.service.js');
const {ProductEntitlementsController}=require('../dist/src/modules/product-entitlements/product-entitlements.controller.js');
const {ProductCapabilitiesController}=require('../dist/src/modules/product-entitlements/product-capabilities.controller.js');
const globalAdmin={id:'a',sessionId:'s',scope:'global',activeGymId:null,isSuperAdmin:true,roles:['SUPER_ADMIN'],mfaEnabled:true};
const ctx=user=>({switchToHttp:()=>({getRequest:()=>({user})})});
test('SEC-01 all global catalog mutations use reinforced guard, reads unchanged',()=>{
  for(const [klass,methods,read] of [[ProductEntitlementsController,['createPlan','createVersion','setEntitlement','publishVersion','retireVersion'],'findPlans'],[ProductCapabilitiesController,['create','retire'],'list']]){
    for(const method of methods) assert.ok(Reflect.getMetadata(GUARDS_METADATA,klass.prototype[method])?.includes(GlobalCatalogMutationGuard),method);
    assert.ok(!Reflect.getMetadata(GUARDS_METADATA,klass.prototype[read])?.includes(GlobalCatalogMutationGuard));
  }
});
test('SEC-01 real step-up service: reject tenant, missing MFA, missing identity and expired sessions',async()=>{
  let queries=0;
  let expiresAt=new Date(Date.now()+60000);
  const stepUp=new StepUpService({session:{findFirst:async q=>{
    queries++;
    assert.equal(q.where.id,'s');assert.equal(q.where.userId,'a');assert.equal(q.where.revokedAt,null);
    assert.ok(q.where.expiresAt.gt instanceof Date);
    return expiresAt ? {stepUpExpiresAt:expiresAt}:null;
  }}});
  const guard=new GlobalCatalogMutationGuard(stepUp);
  for(const user of [undefined,{...globalAdmin,mfaEnabled:false},{...globalAdmin,scope:'tenant',activeGymId:'gym'}, {...globalAdmin,isSuperAdmin:false},{...globalAdmin,roles:['OWNER']},{...globalAdmin,sessionId:''}]){
    await assert.rejects(guard.canActivate(ctx(user)),e=>e.getStatus()===403);
  }
  assert.equal(queries,0);
  assert.equal(await guard.canActivate(ctx(globalAdmin)),true);
  expiresAt=new Date(Date.now()-1000);
  await assert.rejects(guard.canActivate(ctx(globalAdmin)),e=>e.getStatus()===403);
  expiresAt=null;
  await assert.rejects(guard.canActivate(ctx(globalAdmin)),e=>e.getStatus()===403);
});
