import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DietPlan, MealSlot, PatientRecord } from '../src/types.ts';
import {
  deriveRestrictions,
  filterSafeItems,
  findPlanConflicts,
  mergeAvoidList,
} from './dietSafety.ts';

function patient(overrides: Partial<PatientRecord> = {}): PatientRecord {
  return {
    dietaryPreference: 'Vegetarian',
    medicalConditions: '',
    ...overrides,
  } as PatientRecord;
}

function meal(slotName: string, items: string[]): MealSlot {
  return {
    id: 's',
    slotName,
    scheduledTime: '08:00',
    title: slotName,
    items,
    portionNote: '',
    calories: 300,
    proteinGrams: 10,
    carbsGrams: 40,
    fatGrams: 8,
    prepReminderNote: '',
  };
}

function plan(meals: MealSlot[]): DietPlan {
  return {
    id: 'p',
    planTitle: 't',
    cycleDurationDays: 30,
    cycleStartDate: '2026-12-08',
    cycleEndDate: '2027-01-06',
    dailyCaloriesTarget: 1500,
    proteinTargetGrams: 90,
    carbsTargetGrams: 150,
    fatTargetGrams: 50,
    waterTargetLiters: 3,
    waterReminderTimes: [],
    clinicalSummary: '',
    avoidList: [],
    dailyMeals: meals,
    weeklyRotations: [],
    status: 'pending_approval',
    generatedAt: '2026-12-08T00:00:00Z',
  };
}

test('lactose intolerant se no-dairy restriction banti hai', () => {
  const r = deriveRestrictions(patient({ medicalConditions: 'Lactose intolerant' }));
  assert.ok(r.some((x) => x.id === 'no-dairy'), 'no-dairy restriction honi chahiye');
});

test('vegetarian preference se meat ban hota hai', () => {
  const r = deriveRestrictions(patient({ dietaryPreference: 'Vegetarian' }));
  assert.ok(r.some((x) => x.banned.includes('chicken')));
});

test('non-vegetarian ki koi preference restriction nahi (medical se ho sakti hai)', () => {
  const r = deriveRestrictions(patient({ dietaryPreference: 'Non-Vegetarian' }));
  assert.equal(r.filter((x) => x.source === 'preference').length, 0);
});

test('CRITICAL: lactose patient ke plan me Curd conflict pakda jata hai', () => {
  const p = patient({ dietaryPreference: 'Vegetarian', medicalConditions: 'Lactose intolerant' });
  const restrictions = deriveRestrictions(p);
  const dp = plan([meal('Dinner', ['1-2 roti', 'Sabzi', 'Curd'])]);
  const conflicts = findPlanConflicts(dp, restrictions);
  assert.ok(conflicts.length >= 1, 'curd conflict milna chahiye');
  assert.ok(conflicts.some((c) => c.matched === 'curd'));
});

test('safe plan me koi conflict nahi', () => {
  const p = patient({ dietaryPreference: 'Vegetarian', medicalConditions: 'Lactose intolerant' });
  const restrictions = deriveRestrictions(p);
  const dp = plan([meal('Dinner', ['1-2 roti', 'Mixed sabzi', 'Dal'])]);
  assert.equal(findPlanConflicts(dp, restrictions).length, 0);
});

test('vegetarian ke plan me chicken conflict', () => {
  const restrictions = deriveRestrictions(patient({ dietaryPreference: 'Vegetarian' }));
  const dp = plan([meal('Lunch', ['Chicken curry', 'Rice'])]);
  const conflicts = findPlanConflicts(dp, restrictions);
  assert.ok(conflicts.some((c) => c.matched === 'chicken'));
});

test('filterSafeItems dairy items hata deta hai', () => {
  const restrictions = deriveRestrictions(patient({ medicalConditions: 'dairy allergy' }));
  const safe = filterSafeItems(['Dal', 'Curd', 'Paneer tikka', 'Mixed sabzi'], restrictions);
  assert.deepEqual(safe, ['Dal', 'Mixed sabzi']);
});

test('spaced "ice cream" dairy conflict karta hai', () => {
  const restrictions = deriveRestrictions(patient({ medicalConditions: 'dairy' }));
  const dp = plan([meal('Snack', ['Ice cream'])]);
  assert.ok(findPlanConflicts(dp, restrictions).length >= 1);
});

test('mergeAvoidList dedupe karke restriction labels add karta hai', () => {
  const restrictions = deriveRestrictions(patient({ medicalConditions: 'lactose' }));
  const merged = mergeAvoidList(['Sugary drinks', 'Sugary drinks'], restrictions);
  assert.ok(merged.includes('Sugary drinks'));
  assert.equal(merged.filter((x) => x === 'Sugary drinks').length, 1);
  assert.ok(merged.some((x) => x.startsWith('Avoid:')));
});

test('vegan se dairy aur meat dono ban', () => {
  const r = deriveRestrictions(patient({ dietaryPreference: 'Vegan' }));
  const banned = r.flatMap((x) => x.banned);
  assert.ok(banned.includes('paneer'));
  assert.ok(banned.includes('chicken'));
});
