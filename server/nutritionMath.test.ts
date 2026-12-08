import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBmr,
  CALORIE_FLOOR,
  deriveCalorieTargets,
  validateBody,
} from './nutritionMath.ts';

const priya = { weightKg: 74, heightCm: 162, ageYears: 32, gender: 'Female' as const };

test('Priya (female) ka BMR ~1431.5', () => {
  assert.ok(Math.abs(calculateBmr(priya) - 1431.5) < 0.5);
});

test('male BMR female se 166 zyada', () => {
  const f = calculateBmr(priya);
  const m = calculateBmr({ ...priya, gender: 'Male' });
  assert.ok(Math.abs(m - f - 166) < 0.5);
});

test('Priya weight-loss: target TDEE se kam aur floor se oopar', () => {
  const t = deriveCalorieTargets(priya, 74, 66);
  assert.equal(t.goal, 'lose');
  assert.ok(t.targetKcal < t.tdee, 'target tdee se kam hona chahiye');
  assert.ok(t.targetKcal >= CALORIE_FLOOR.female, 'floor se oopar');
});

test('aggressive loss (chhoti body) floor pe clamp + note', () => {
  const t = deriveCalorieTargets(
    { weightKg: 45, heightCm: 150, ageYears: 60, gender: 'Female' },
    45,
    38
  );
  assert.equal(t.targetKcal, CALORIE_FLOOR.female);
  assert.ok(t.clampedToFloor);
  assert.ok(t.notes.length >= 1);
});

test('macros ka kcal target ke kareeb reconstruct hota hai', () => {
  const t = deriveCalorieTargets(priya, 74, 66);
  const kcal = t.macros.proteinGrams * 4 + t.macros.carbsGrams * 4 + t.macros.fatGrams * 9;
  assert.ok(Math.abs(kcal - t.targetKcal) < 60, `macros ${kcal} vs target ${t.targetKcal}`);
});

test('har patient ko alag target (ab flat 1550 nahi)', () => {
  const a = deriveCalorieTargets(priya, 74, 66).targetKcal;
  const b = deriveCalorieTargets(
    { weightKg: 95, heightCm: 180, ageYears: 40, gender: 'Male' },
    95,
    85
  ).targetKcal;
  assert.notEqual(a, b);
});

test('validateBody garbage input reject karta hai (H1)', () => {
  const r = validateBody({ age: -5, heightCm: 900, currentWeightKg: 0, targetWeightKg: -10 });
  assert.equal(r.ok, false);
  assert.ok(r.errors.length >= 3);
});

test('validateBody sahi input accept karta hai', () => {
  const r = validateBody({ age: 32, heightCm: 162, currentWeightKg: 74, targetWeightKg: 66 });
  assert.equal(r.ok, true);
  assert.equal(r.errors.length, 0);
});
