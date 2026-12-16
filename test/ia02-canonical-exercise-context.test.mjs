import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {AiContextBuilderService}=require('../dist/src/modules/ai/context/ai-context-builder.service.js');
const {AiSanitizerService}=require('../dist/src/modules/ai/security/ai-sanitizer.service.js');

test('IA-02 builds a bounded canonical catalog and tenant-scoped equipment after student authorization',async()=>{
  const exerciseId='e9ce9011-b8d3-4bde-a926-3c030e2500b7';
  const equipmentId='2cd3fd14-b832-4c53-90a9-e46ea9e46af2';
  let studentFound=true,calls=0;
  const builder=new AiContextBuilderService({
    student:{findFirst:async q=>{
      assert.deepEqual(q.where,{id:'student-a',gymId:'gym-a',status:'ACTIVE'});
      return studentFound?{id:'student-a',goal:'Força',level:'Iniciante',consentHealth:false,workouts:[],assessments:[{id:'a',weight:77}]}:null;
    }},
    exercise:{findMany:async q=>{
      calls++;assert.equal(q.take,50);
      assert.deepEqual(q.select,{id:true,name:true,muscleGroup:true,movement:true,level:true,contraindications:true});
      return [{id:exerciseId,name:'Agachamento',muscleGroup:'Pernas',movement:'Agachar',level:'Iniciante',contraindications:['Restrição de joelho']}];
    }},
    equipment:{findMany:async q=>{
      calls++;assert.equal(q.take,50);
      assert.deepEqual(q.where,{gymId:'gym-a',active:true,operationalStatus:'OPERATIONAL',catalogItem:{active:true}});
      return [{id:equipmentId,name:'Barra',catalogItemId:'catalog-a'}];
    }},
  },new AiSanitizerService(),{});
  const req={gymId:'gym-a',studentId:'student-a',purpose:'workout_candidate_generation',includeHealthData:true};
  const output=await builder.buildWorkoutGenerationContext(req);
  assert.deepEqual(output.exercises,[{exerciseId,name:'Agachamento',muscleGroup:'Pernas',movement:'Agachar',level:'Iniciante',contraindications:['Restrição de joelho']}]);
  assert.equal(output.equipment[0].id,equipmentId);
  assert.equal(output.health,undefined);
  assert.equal(calls,2);
  studentFound=false;
  await assert.rejects(builder.buildWorkoutGenerationContext(req),e=>e.getStatus()===404);
  assert.equal(calls,2);
});

test('IA-02 prioritizes mapped canonical exercises outside alphabetical first page without forwarding catalog metadata',async()=>{
  const mappedId='e9ce9011-b8d3-4bde-a926-3c030e2500b8';
  const equipmentId='2cd3fd14-b832-4c53-90a9-e46ea9e46af2';
  const mapped={id:mappedId,name:'Zercher squat',muscleGroup:'Pernas',movement:'Agachar',level:'Avançado'};
  const calls=[];
  const builder=new AiContextBuilderService({
    student:{findFirst:async()=>({id:'student-a',goal:'Força',level:'Iniciante',consentHealth:false,workouts:[],assessments:[]})},
    equipment:{findMany:async q=>{
      assert.equal(q.where.gymId,'gym-a');assert.equal(q.where.operationalStatus,'OPERATIONAL');
      return [{id:equipmentId,name:'Barra',catalogItemId:'catalog-a',catalogItem:{metadata:{internalNote:'never-forward',exerciseMappings:[
        {exerciseId:mappedId,exerciseName:'Zercher squat',compatibility:'PRIMARY',priority:1,sourceVersion:'fixture'},
      ]}}}];
    }},
    exercise:{findMany:async q=>{calls.push(q);return q.where?.OR ? [mapped] : [];}},
  },new AiSanitizerService(),{});
  const output=await builder.buildWorkoutGenerationContext({gymId:'gym-a',studentId:'student-a',purpose:'workout_candidate_generation'});
  assert.equal(output.exercises[0].exerciseId,mappedId);
  assert.deepEqual(output.equipment,[{id:equipmentId,name:'Barra',catalogItemId:'catalog-a'}]);
  assert.equal(calls[0].take,500);
  assert.deepEqual(calls[1].where.id.notIn,[mappedId]);
  assert.equal(calls[1].take,49);
  assert.equal(JSON.stringify(output).includes('never-forward'),false);
});

test('canonical UUID with numeric suffix survives redaction without weakening secret or card filtering',()=>{
  const sanitizer=new AiSanitizerService();
  const id='12345678-1234-4123-8123-123456789012';
  const result=sanitizer.sanitize({exerciseId:id,cardNumber:'4111111111111111',note:'reference 4111111111111111',authorization:id});
  assert.equal(result.exerciseId,id);
  assert.equal(result.cardNumber,undefined);
  assert.equal(result.authorization,undefined);
  assert.equal(result.note,'reference [REDACTED]');
});
