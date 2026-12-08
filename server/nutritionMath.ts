/**
 * Nutrition math — pure functions, koi side effect / I/O nahi.
 *
 * Yeh ek nutritionist ke tool ka hisaab-kitab hai, medical advice nahi.
 * Numbers ESTIMATES hain; final faisla doctor ka.
 *
 * References:
 *  - BMR: Mifflin-St Jeor, Am J Clin Nutr 1990;51(2):241-7
 *  - Macro energy: Atwater (carb 4, protein 4, fat 9 kcal/g)
 */

import type { Gender } from '../src/types.ts';

export const ACTIVITY_FACTORS = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
} as const;

export type ActivityLevel = keyof typeof ACTIVITY_FACTORS;

/** Bina medical supervision ke in se neeche daily intake safe nahi. */
export const CALORIE_FLOOR: Record<'female' | 'male', number> = {
  female: 1200,
  male: 1500,
};

/** Weight loss me ek baar me max daily deficit (~0.7 kg/week se tez nahi). */
const MAX_DEFICIT_KCAL = 600;
/** Weight gain me max daily surplus. */
const MAX_SURPLUS_KCAL = 400;

const KCAL_PER_GRAM = { carbs: 4, protein: 4, fat: 9 } as const;

/** Plausible ranges — garbage input yahin pakda jata hai (H1 bhi isi se fix). */
export const BODY_LIMITS = {
  weightKg: { min: 20, max: 400 },
  heightCm: { min: 100, max: 250 },
  ageYears: { min: 12, max: 120 },
} as const;

export interface BodyProfile {
  weightKg: number;
  heightCm: number;
  ageYears: number;
  gender: Gender;
  activity?: ActivityLevel;
}

export interface MacroTargets {
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
}

export interface CalorieTargets {
  bmr: number;
  tdee: number;
  /** Safety floor ke saath final daily target (rounded). */
  targetKcal: number;
  goal: 'lose' | 'maintain' | 'gain';
  clampedToFloor: boolean;
  macros: MacroTargets;
  /** Doctor ko dikhane ke notes (khali = sab theek). */
  notes: string[];
}

/** Mifflin-St Jeor. male: +5, female/other: -161 (conservative). */
export function calculateBmr({ weightKg, heightCm, ageYears, gender }: BodyProfile): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * ageYears;
  return gender === 'Male' ? base + 5 : base - 161;
}

export function calculateTdee(profile: BodyProfile): number {
  const factor = ACTIVITY_FACTORS[profile.activity ?? 'sedentary'];
  return calculateBmr(profile) * factor;
}

/**
 * Body + goal (current vs target weight) se daily calorie + macro target.
 * Weight loss me protein zyada (muscle bachane ke liye).
 */
export function deriveCalorieTargets(
  profile: BodyProfile,
  currentWeightKg: number,
  targetWeightKg: number
): CalorieTargets {
  const notes: string[] = [];
  const floorKey = profile.gender === 'Male' ? 'male' : 'female';
  const floor = CALORIE_FLOOR[floorKey];

  const bmr = calculateBmr(profile);
  const tdee = calculateTdee(profile);

  let goal: 'lose' | 'maintain' | 'gain' = 'maintain';
  const diff = currentWeightKg - targetWeightKg;
  if (diff >= 2) goal = 'lose';
  else if (diff <= -2) goal = 'gain';

  let requested = tdee;
  if (goal === 'lose') requested = tdee - MAX_DEFICIT_KCAL;
  else if (goal === 'gain') requested = tdee + MAX_SURPLUS_KCAL;

  const clampedToFloor = requested < floor;
  if (clampedToFloor) {
    notes.push(
      `Calorie target ko ${floor} kcal pe rok diya gaya. ` +
        `${floorKey === 'female' ? 'Female' : 'Male'} clients ke liye is se neeche ` +
        `medical supervision ke bina safe nahi.`
    );
  }
  const targetKcal = Math.round(clampedToFloor ? floor : requested);

  // Macro split goal ke hisaab se.
  const split =
    goal === 'lose'
      ? { proteinPct: 30, carbsPct: 40, fatPct: 30 }
      : goal === 'gain'
        ? { proteinPct: 25, carbsPct: 50, fatPct: 25 }
        : { proteinPct: 25, carbsPct: 45, fatPct: 30 };

  const macros = splitMacros(targetKcal, split);

  return { bmr: round1(bmr), tdee: round1(tdee), targetKcal, goal, clampedToFloor, macros, notes };
}

export function splitMacros(
  targetKcal: number,
  split: { proteinPct: number; carbsPct: number; fatPct: number }
): MacroTargets {
  return {
    proteinGrams: Math.round((targetKcal * split.proteinPct) / 100 / KCAL_PER_GRAM.protein),
    carbsGrams: Math.round((targetKcal * split.carbsPct) / 100 / KCAL_PER_GRAM.carbs),
    fatGrams: Math.round((targetKcal * split.fatPct) / 100 / KCAL_PER_GRAM.fat),
  };
}

export interface BodyValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Patient body numbers valid range me hain ya nahi.
 * (H1: pehle galat input chup-chaap default ho jata tha.)
 */
export function validateBody(input: {
  age: unknown;
  heightCm: unknown;
  currentWeightKg: unknown;
  targetWeightKg: unknown;
}): BodyValidationResult {
  const errors: string[] = [];
  const checks: Array<[string, unknown, { min: number; max: number }]> = [
    ['Age', input.age, BODY_LIMITS.ageYears],
    ['Height (cm)', input.heightCm, BODY_LIMITS.heightCm],
    ['Current weight (kg)', input.currentWeightKg, BODY_LIMITS.weightKg],
    ['Target weight (kg)', input.targetWeightKg, BODY_LIMITS.weightKg],
  ];
  for (const [label, value, range] of checks) {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      errors.push(`${label} ek number hona chahiye.`);
    } else if (n < range.min || n > range.max) {
      errors.push(`${label} ${range.min}-${range.max} ke beech hona chahiye (mila: ${n}).`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
