import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Candidate = { exerciseName: string; directVideoUrl: string | null; status: string };
const queue: { items: Candidate[] } = JSON.parse(readFileSync(
  join(process.cwd(), 'data/exercises/youtube-curation-queue.pt-BR.v1.json'), 'utf8',
));
const withheld = new Map(queue.items.filter(item => item.status !== 'APPROVED')
  .map(item => [item.exerciseName, item.directVideoUrl]));

export function visibleExercise<T extends { name: string; videoUrl: string | null }>(exercise: T): T {
  if (exercise.videoUrl && withheld.get(exercise.name) === exercise.videoUrl) {
    return { ...exercise, videoUrl: null };
  }
  return exercise;
}

export function visibleWorkout<T extends { sessions: { exercises: { exercise: { name: string; videoUrl: string | null } }[] }[] }>(workout: T): T {
  return { ...workout, sessions: workout.sessions.map(session => ({
    ...session, exercises: session.exercises.map(item => ({ ...item, exercise: visibleExercise(item.exercise) })),
  })) };
}
