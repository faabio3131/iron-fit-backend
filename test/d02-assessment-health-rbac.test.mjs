import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
require('reflect-metadata');
const {Reflector}=require('@nestjs/core');
const {RolesGuard}=require('../dist/src/common/guards/roles.guard.js');
const {AssessmentsController,AssessmentsByIdController}=require('../dist/src/modules/assessments/assessments.controller.js');
const guard=new RolesGuard(new Reflector());
for(const [klass,handler] of [[AssessmentsController,'findAllByStudent'],[AssessmentsByIdController,'findOne'],[AssessmentsController,'create']]){
  test('D-02 '+handler+': health information requires clinical staff authority',()=>{
    const check=(roles)=>guard.canActivate({getHandler:()=>klass.prototype[handler],getClass:()=>klass,switchToHttp:()=>({getRequest:()=>({user:{roles}})})});
    assert.equal(check(['RECEPTION']),false);
    assert.equal(check(['STUDENT']),false);
    assert.equal(check([]),false);
    for(const role of ['OWNER','MANAGER','TRAINER','SUPER_ADMIN']) assert.equal(check([role]),true);
    assert.equal(check(['RECEPTION','TRAINER']),true);
  });
}
