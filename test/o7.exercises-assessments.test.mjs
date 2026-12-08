import test from 'node:test';
import assert from 'node:assert/strict';

const { ExercisesService } = await import('../dist/src/modules/exercises/exercises.service.js');
const { AssessmentsService } = await import('../dist/src/modules/assessments/assessments.service.js');

test('O7 exercise library pushes search and filters into the canonical query', async () => {
  let observed = null;
  const prisma = {
    exercise: {
      findMany: async (args) => {
        observed = args;
        return [];
      },
    },
  };
  const service = new ExercisesService(prisma);
  await service.findAll({
    search: 'agach',
    muscleGroup: 'Pernas',
    movement: 'Agachamento',
    level: 'Intermediário',
  }, { id: 'owner-a', roles: ['OWNER'], scope: 'tenant', activeGymId: 'gym-a', isSuperAdmin: false });

  assert.equal(observed.where.muscleGroup.equals, 'Pernas');
  assert.equal(observed.where.movement.equals, 'Agachamento');
  assert.equal(observed.where.level.equals, 'Intermediário');
  assert.equal(observed.where.OR[0].name.contains, 'agach');
  assert.deepEqual(observed.include, {
    _count: { select: { workoutExercises: { where: { session: { workout: { student: { gymId: 'gym-a' } } } } } } },
  });
});

test('O7 assessment history stays tenant-scoped and reports linked workout count', async () => {
  let assessmentArgs = null;
  const prisma = {
    student: {
      findFirst: async ({ where }) => where.id === 'student-1' && where.gymId === 'gym-1'
        ? { id: 'student-1' }
        : null,
    },
    assessment: {
      findMany: async (args) => {
        assessmentArgs = args;
        return [{
          id: 'assessment-1',
          weight: 80,
          height: 180,
          bmi: 24.7,
          bodyFatPercent: 18,
          measurements: { waist: 88 },
          restrictions: null,
          notes: 'Base',
          createdAt: new Date('2026-09-30T00:00:00Z'),
          _count: { workouts: 2 },
        }];
      },
    },
  };
  const service = new AssessmentsService(prisma);
  const rows = await service.findAllByStudent('student-1', 'gym-1');

  assert.equal(assessmentArgs.where.studentId, 'student-1');
  assert.deepEqual(assessmentArgs.include, {
    _count: { select: { workouts: true } },
  });
  assert.equal(rows[0].workoutCount, 2);
  await assert.rejects(
    () => service.findAllByStudent('student-1', 'gym-2'),
    /Aluno não encontrado/,
  );
});

test('O7 assessment detail counts workout associations without widening tenant scope', async () => {
  let counted = null;
  const prisma = {
    assessment: {
      findUnique: async ({ where }) => ({
        id: where.id, student: { gymId: 'gym-1', user: { name: 'Aluno' } },
        weight: 70, height: 175, bmi: 22.9, bodyFatPercent: 17,
        measurements: null, restrictions: null, notes: null,
        createdAt: new Date('2026-09-30T00:00:00Z'),
      }),
    },
    workout: {
      count: async ({ where }) => { counted = where; return 3; },
    },
  };
  const service = new AssessmentsService(prisma);
  const result = await service.findOne('assessment-1', 'gym-1');
  assert.equal(result.workoutCount, 3);
  assert.deepEqual(counted, { assessmentId: 'assessment-1' });
  await assert.rejects(() => service.findOne('assessment-1', 'gym-2'), /Avaliação não encontrada/);
});

test('catalog read rejects missing tenant and does not expose platform-wide prescription counts', async () => {
  const queries = [];
  const service = new ExercisesService({ exercise: { findMany: async query => { queries.push(query); return []; } } });
  await assert.rejects(() => service.findAll({}), e => e.getStatus() === 403);
  await assert.rejects(() => service.findAll({}, { id: 'x', scope: 'tenant', activeGymId: null, roles: ['OWNER'], isSuperAdmin: false }), e => e.getStatus() === 403);
  assert.equal(queries.length, 0);
  await service.findAll({}, { id: 'admin-a', scope: 'global', activeGymId: null, roles: ['SUPER_ADMIN'], isSuperAdmin: true });
  assert.equal(queries.length, 1);
  assert.equal(queries[0].include, undefined);
});
