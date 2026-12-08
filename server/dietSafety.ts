/**
 * Diet safety — pure functions, koi I/O nahi.
 *
 * Do kaam:
 *  1. Patient ki dietary preference + medical conditions se banned ingredients
 *     ki list banata hai (deriveRestrictions).
 *  2. Kisi diet plan ke saare meal items ko un restrictions ke against scan
 *     karta hai aur conflicts lauta deta hai (findPlanConflicts).
 *
 * Yeh C1 ka safety net hai: chahe plan AI ne banaya ho ya template ne,
 * approve karne se pehle allergy/diet conflict pakda jaata hai.
 *
 * NOTE: Yeh ek keyword-based safety aid hai, poora clinical faisla nahi.
 * Doctor hamesha final review karega. Naye ingredient aa sakte hain jo yeh
 * miss kare — isiliye "block" nahi, doctor ko dikha ke acknowledge karwata hai.
 */

import type { DietPlan, PatientRecord } from '../src/types.ts';

export interface Restriction {
  /** Short id, e.g. "no-dairy". */
  id: string;
  /** Doctor ko dikhane waala label. */
  label: string;
  /** Lowercase keywords jo meal items me nahi hone chahiye. */
  banned: string[];
  /** Kahan se aaya: dietary preference ya medical condition. */
  source: 'preference' | 'condition';
}

export interface PlanConflict {
  restrictionId: string;
  restrictionLabel: string;
  /** Plan ka kaunsa hissa (meal slot name ya "Avoid list"). */
  location: string;
  /** Jo text conflict kar raha hai. */
  item: string;
  /** Kaunsa banned keyword match hua. */
  matched: string;
}

// Dietary-preference se banned ingredients.
const PREFERENCE_BANS: Record<string, { label: string; banned: string[] }> = {
  Vegetarian: {
    label: 'Vegetarian (no meat/fish/egg)',
    banned: [
      'chicken', 'mutton', 'lamb', 'beef', 'pork', 'fish', 'prawn', 'shrimp',
      'crab', 'egg', 'omelette', 'omelet', 'bacon', 'ham', 'meat', 'keema',
      'seafood', 'tuna', 'salmon',
    ],
  },
  Eggetarian: {
    label: 'Eggetarian (egg ok, no meat/fish)',
    banned: [
      'chicken', 'mutton', 'lamb', 'beef', 'pork', 'fish', 'prawn', 'shrimp',
      'crab', 'bacon', 'ham', 'meat', 'keema', 'seafood', 'tuna', 'salmon',
    ],
  },
  Vegan: {
    label: 'Vegan (no animal products)',
    banned: [
      'chicken', 'mutton', 'lamb', 'beef', 'pork', 'fish', 'prawn', 'shrimp',
      'crab', 'egg', 'omelette', 'omelet', 'bacon', 'ham', 'meat', 'keema',
      'seafood', 'tuna', 'salmon', 'milk', 'curd', 'yogurt', 'yoghurt',
      'paneer', 'cheese', 'butter', 'ghee', 'cream', 'buttermilk', 'lassi',
      'khoya', 'honey', 'mayonnaise', 'mayo',
    ],
  },
  Jain: {
    label: 'Jain (no meat/egg, no onion/garlic/root veg)',
    banned: [
      'chicken', 'mutton', 'fish', 'egg', 'meat', 'seafood', 'prawn',
      'onion', 'garlic', 'potato', 'ginger', 'carrot', 'radish', 'beetroot',
      'yam', 'turnip',
    ],
  },
  'Non-Vegetarian': { label: 'Non-Vegetarian', banned: [] },
};

// Medical-condition text me yeh phrase mile to yeh ingredients ban.
const CONDITION_RULES: Array<{ id: string; label: string; match: string[]; banned: string[] }> = [
  {
    id: 'no-dairy',
    label: 'Lactose intolerant / dairy-free',
    match: ['lactose', 'dairy', 'milk allergy', 'no dairy', 'no milk'],
    banned: [
      'milk', 'curd', 'yogurt', 'yoghurt', 'paneer', 'cheese', 'butter',
      'ghee', 'cream', 'buttermilk', 'lassi', 'khoya', 'kheer',
    ],
  },
  {
    id: 'no-gluten',
    label: 'Gluten-free / celiac',
    match: ['celiac', 'coeliac', 'gluten'],
    banned: ['wheat', 'roti', 'chapati', 'bread', 'maida', 'pasta', 'suji', 'rava', 'barley', 'dalia', 'poha'],
  },
  {
    id: 'no-nuts',
    label: 'Nut allergy',
    match: ['nut allergy', 'peanut', 'tree nut', 'nut-allergic'],
    banned: ['nut', 'nuts', 'peanut', 'almond', 'cashew', 'walnut', 'pistachio'],
  },
  {
    id: 'low-sugar',
    label: 'Diabetes (limit added sugar)',
    match: ['diabetes', 'diabetic', 'high sugar', 'high blood sugar'],
    banned: ['sugar', 'jaggery', 'honey', 'sweet', 'mithai', 'gulab jamun', 'jalebi', 'soft drink', 'cola'],
  },
];

/** Patient se saari restrictions nikaalo. */
export function deriveRestrictions(
  patient: Pick<PatientRecord, 'dietaryPreference' | 'medicalConditions'>
): Restriction[] {
  const out: Restriction[] = [];

  const pref = PREFERENCE_BANS[patient.dietaryPreference];
  if (pref && pref.banned.length > 0) {
    out.push({
      id: `pref-${patient.dietaryPreference.toLowerCase()}`,
      label: pref.label,
      banned: pref.banned,
      source: 'preference',
    });
  }

  const conditionText = (patient.medicalConditions || '').toLowerCase();
  for (const rule of CONDITION_RULES) {
    if (rule.match.some((m) => conditionText.includes(m))) {
      out.push({ id: rule.id, label: rule.label, banned: rule.banned, source: 'condition' });
    }
  }

  return out;
}

/** Ek text me koi banned keyword hai? (word-ish boundary, substring se bachne ke liye). */
function findBanned(text: string, banned: string[]): string | null {
  const lower = ` ${text.toLowerCase().replace(/[^a-z\s]/g, ' ')} `;
  for (const word of banned) {
    if (lower.includes(` ${word} `) || lower.includes(` ${word}s `)) return word;
  }
  return null;
}

/**
 * Plan ke saare meal items + avoidList ko restrictions ke against scan karo.
 * Khali array = koi conflict nahi.
 */
export function findPlanConflicts(plan: DietPlan, restrictions: Restriction[]): PlanConflict[] {
  const conflicts: PlanConflict[] = [];
  if (restrictions.length === 0) return conflicts;

  for (const meal of plan.dailyMeals) {
    const texts: Array<[string, string]> = [
      [meal.slotName, meal.title],
      ...meal.items.map((it) => [meal.slotName, it] as [string, string]),
    ];
    for (const [location, item] of texts) {
      for (const r of restrictions) {
        const matched = findBanned(item, r.banned);
        if (matched) {
          conflicts.push({
            restrictionId: r.id,
            restrictionLabel: r.label,
            location,
            item,
            matched,
          });
        }
      }
    }
  }

  return conflicts;
}

/** avoidList me restrictions ke labels add karo (dedup). */
export function mergeAvoidList(existing: string[], restrictions: Restriction[]): string[] {
  const set = new Set(existing.map((s) => s.trim()).filter(Boolean));
  for (const r of restrictions) set.add(`Avoid: ${r.label}`);
  return [...set];
}

/** Ek item list me se banned items hata do (safe items hi bache). */
export function filterSafeItems(items: string[], restrictions: Restriction[]): string[] {
  if (restrictions.length === 0) return items;
  return items.filter((item) => !restrictions.some((r) => findBanned(item, r.banned)));
}
