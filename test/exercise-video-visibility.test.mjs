import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleExercise, visibleWorkout } from '../dist/src/modules/exercises/visible-exercise-video.js';

test('historical candidates remain stored but are withheld from the library and nested workouts', () => {
  const exercise = {name:'Supino reto com barra',videoUrl:'https://youtu.be/EZMYCLKuGow'};
  const workout = {sessions:[{exercises:[{exercise}]}]};
  assert.equal(visibleExercise(exercise).videoUrl,null);
  assert.equal(visibleWorkout(workout).sessions[0].exercises[0].exercise.videoUrl,null);
  assert.equal(exercise.videoUrl,'https://youtu.be/EZMYCLKuGow');
  const custom = {...exercise,videoUrl:'https://example.com/curated'};
  assert.equal(visibleExercise(custom),custom);
});
