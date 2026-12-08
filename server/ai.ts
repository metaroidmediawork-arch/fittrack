import { GoogleGenAI, Type } from '@google/genai';
import type { DietPlan, DailyMealLog, MealSlot, PatientRecord, WhatsAppMessage } from '../src/types.ts';
import { addDaysDateStr, getTodayDateStr } from './store.ts';
import { deriveCalorieTargets } from './nutritionMath.ts';
import {
  deriveRestrictions,
  filterSafeItems,
  findPlanConflicts,
  mergeAvoidList,
} from './dietSafety.ts';

function hasGeminiKey(): boolean {
  const k = process.env.GEMINI_API_KEY;
  return Boolean(k && k.trim().length > 0 && k !== 'MY_GEMINI_API_KEY');
}

/**
 * Ek meal slot ka blueprint. `itemPool` se restriction-safe items chune jate hain;
 * `fallbackItem` tab use hota hai jab pool ke saare items ban ho jaayein.
 * `caloriePct` = din ke total calories ka hissa.
 */
interface SlotBlueprint {
  slotName: string;
  scheduledTime: string;
  title: string;
  itemPool: string[];
  fallbackItem: string;
  caloriePct: number;
  proteinPct: number;
}

const SLOT_BLUEPRINTS: SlotBlueprint[] = [
  {
    slotName: 'Breakfast',
    scheduledTime: '08:00',
    title: 'Light breakfast',
    itemPool: ['Vegetable oats', 'Poha', 'Idli with sambar', 'Besan chilla', 'Dalia', 'Fruit bowl', 'Black coffee or green tea'],
    fallbackItem: 'Fruit bowl',
    caloriePct: 0.22,
    proteinPct: 0.2,
  },
  {
    slotName: 'Mid-Morning',
    scheduledTime: '10:30',
    title: 'Light snack',
    itemPool: ['Seasonal fruit', 'Roasted chana', 'Handful of nuts', 'Coconut water'],
    fallbackItem: 'Seasonal fruit',
    caloriePct: 0.1,
    proteinPct: 0.06,
  },
  {
    slotName: 'Lunch',
    scheduledTime: '13:00',
    title: 'Balanced lunch',
    itemPool: ['2 roti', 'Brown rice', 'Dal', 'Rajma or chole', 'Mixed sabzi', 'Green salad', 'Curd', 'Tofu bhurji'],
    fallbackItem: 'Dal with brown rice',
    caloriePct: 0.3,
    proteinPct: 0.32,
  },
  {
    slotName: 'Evening Snack',
    scheduledTime: '16:30',
    title: 'Evening snack',
    itemPool: ['Roasted chana', 'Sprouts chaat', 'Fruit', 'Green tea', 'Handful of nuts'],
    fallbackItem: 'Sprouts chaat',
    caloriePct: 0.1,
    proteinPct: 0.1,
  },
  {
    slotName: 'Dinner',
    scheduledTime: '19:30',
    title: 'Light dinner',
    itemPool: ['1-2 roti', 'Mixed sabzi', 'Dal', 'Paneer or tofu', 'Curd', 'Soup', 'Green salad'],
    fallbackItem: 'Vegetable soup with salad',
    caloriePct: 0.28,
    proteinPct: 0.32,
  },
];

/**
 * Offline fallback used ONLY when GEMINI_API_KEY is not set.
 *
 * Ab yeh patient ki body (BMR/TDEE se calorie target) aur dietary preference +
 * medical conditions (restriction-safe items) dono ko padhta hai. Pehle sab
 * patients ko same 1550 kcal "curd" plan milta tha — C1 fix.
 */
function fallbackDietPlan(patient: PatientRecord): DietPlan {
  const today = getTodayDateStr();
  const restrictions = deriveRestrictions(patient);

  const targets = deriveCalorieTargets(
    {
      weightKg: patient.currentWeightKg,
      heightCm: patient.heightCm,
      ageYears: patient.age,
      gender: patient.gender,
      activity: 'sedentary',
    },
    patient.currentWeightKg,
    patient.targetWeightKg
  );

  const dailyMeals: MealSlot[] = SLOT_BLUEPRINTS.map((bp, index) => {
    const safe = filterSafeItems(bp.itemPool, restrictions);
    const items = safe.length > 0 ? safe.slice(0, 4) : [bp.fallbackItem];
    const calories = Math.round(targets.targetKcal * bp.caloriePct);
    const proteinGrams = Math.round(targets.macros.proteinGrams * bp.proteinPct);
    return {
      id: `slot_${index + 1}_${Math.random().toString(36).slice(2, 6)}`,
      slotName: bp.slotName,
      scheduledTime: bp.scheduledTime,
      title: bp.title,
      items,
      portionNote: 'Normal portion — doctor edit kar sakte hain',
      calories,
      proteinGrams,
      carbsGrams: Math.round((calories * 0.45) / 4),
      fatGrams: Math.round((calories * 0.28) / 9),
      prepReminderNote: `Please prepare your ${bp.slotName.toLowerCase()} for ${bp.scheduledTime}.`,
    };
  });

  const summaryBits = [
    `Starter template (AI not configured). Target ~${targets.targetKcal} kcal/day`,
    `(goal: ${targets.goal}, BMR ${targets.bmr}, TDEE ${targets.tdee}).`,
    ...targets.notes,
  ];
  if (restrictions.length > 0) {
    summaryBits.push(`Restrictions applied: ${restrictions.map((r) => r.label).join('; ')}.`);
  }
  summaryBits.push('Doctor should review and edit before approval.');

  const plan: DietPlan = {
    id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    planTitle: `${patient.packageName} Protocol (starter template)`,
    cycleDurationDays: 30,
    cycleStartDate: today,
    cycleEndDate: addDaysDateStr(today, 29),
    dailyCaloriesTarget: targets.targetKcal,
    proteinTargetGrams: targets.macros.proteinGrams,
    carbsTargetGrams: targets.macros.carbsGrams,
    fatTargetGrams: targets.macros.fatGrams,
    waterTargetLiters: 3,
    waterReminderTimes: ['08:00', '10:30', '12:30', '15:00', '17:30', '19:30', '21:00'],
    clinicalSummary: summaryBits.join(' '),
    avoidList: mergeAvoidList(['Sugary drinks', 'Deep-fried snacks'], restrictions),
    dailyMeals,
    weeklyRotations: [1, 2, 3, 4].map((n) => ({
      weekNumber: n,
      theme: `Week ${n} routine`,
      swapNotes: 'Keep the same structure.',
    })),
    status: 'pending_approval',
    generatedAt: new Date().toISOString(),
  };

  // Safety net: template ke baad bhi agar koi conflict bacha, summary me flag karo.
  const conflicts = findPlanConflicts(plan, restrictions);
  if (conflicts.length > 0) {
    plan.clinicalSummary +=
      ` WARNING: ${conflicts.length} item(s) patient restrictions se conflict karte hain ` +
      `(${conflicts.map((c) => `${c.item} [${c.restrictionLabel}]`).join(', ')}). Doctor review kare.`;
  }

  return plan;
}

const AI_RETRY_DELAYS_MS = [2_000, 6_000, 15_000];

function isTransientAiError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /(503|429|500)|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded/i.test(text);
}

/** Gemini sometimes answers 503 "high demand". Retry a few times before giving up. */
async function generateWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0]
): ReturnType<GoogleGenAI['models']['generateContent']> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      if (attempt >= AI_RETRY_DELAYS_MS.length || !isTransientAiError(err)) throw err;
      console.warn(`Gemini busy (attempt ${attempt + 1}), retrying in ${AI_RETRY_DELAYS_MS[attempt] / 1000}s`);
      await new Promise((resolve) => setTimeout(resolve, AI_RETRY_DELAYS_MS[attempt]));
    }
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0 || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateMonthlyDietPlan(
  patient: PatientRecord,
  doctorName: string,
  clinicName: string
): Promise<DietPlan> {
  if (!hasGeminiKey()) return fallbackDietPlan(patient);
  const ai = getGeminiClient();

  const prompt = [
    `Create a clinically sound, culturally realistic 30-day monthly diet plan for a Nutriz patient under ${doctorName} (${clinicName}).`,
    `Patient Profile:`,
    `- Name: ${patient.fullName}, Age: ${patient.age}, Gender: ${patient.gender}`,
    `- Height: ${patient.heightCm} cm, Current Weight: ${patient.currentWeightKg} kg, Target Weight: ${patient.targetWeightKg} kg`,
    `- Monthly Package: ${patient.packageName}`,
    `- Dietary Preference: ${patient.dietaryPreference}`,
    `- Medical Conditions / Allergies: ${patient.medicalConditions || 'None reported'}`,
    `- Specific Patient Requirements & Routine: ${patient.requirements || 'Balanced sustainable Indian/home-cooked meals'}`,
    ``,
    `Requirements:`,
    `1. Design 6 scheduled daily meal slots in 24-hour HH:MM format (e.g., "07:30", "09:00", "11:30", "13:30", "17:00", "20:00") so 1-hour-before WhatsApp reminders fire accurately.`,
    `2. Ensure every meal obeys their dietary preference (${patient.dietaryPreference}) and medical conditions.`,
    `3. Provide 4 weekly progression themes (Week 1 to Week 4) covering the full 30-day monthly plan.`,
    `4. Provide 7 realistic hydration reminder times ("HH:MM") across the waking day matching waterTargetLiters.`,
    `5. Keep prepReminderNote practical and concise (1 sentence) for the 1-hour pre-meal WhatsApp notification.`,
  ].join('\n');

  const response = await generateWithRetry(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are a senior clinical nutritionist AI assisting licensed doctors on Nutriz. Produce accurate, safe, structured monthly nutrition protocols tailored to Indian & international home-cooked meals.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          planTitle: { type: Type.STRING },
          dailyCaloriesTarget: { type: Type.INTEGER },
          proteinTargetGrams: { type: Type.INTEGER },
          carbsTargetGrams: { type: Type.INTEGER },
          fatTargetGrams: { type: Type.INTEGER },
          waterTargetLiters: { type: Type.NUMBER },
          waterReminderTimes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          clinicalSummary: { type: Type.STRING },
          avoidList: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          dailyMeals: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                slotName: { type: Type.STRING },
                scheduledTime: { type: Type.STRING },
                title: { type: Type.STRING },
                items: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                portionNote: { type: Type.STRING },
                calories: { type: Type.INTEGER },
                proteinGrams: { type: Type.INTEGER },
                carbsGrams: { type: Type.INTEGER },
                fatGrams: { type: Type.INTEGER },
                prepReminderNote: { type: Type.STRING },
              },
              required: [
                'slotName',
                'scheduledTime',
                'title',
                'items',
                'portionNote',
                'calories',
                'proteinGrams',
                'carbsGrams',
                'fatGrams',
                'prepReminderNote',
              ],
            },
          },
          weeklyRotations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                weekNumber: { type: Type.INTEGER },
                theme: { type: Type.STRING },
                swapNotes: { type: Type.STRING },
              },
              required: ['weekNumber', 'theme', 'swapNotes'],
            },
          },
        },
        required: [
          'planTitle',
          'dailyCaloriesTarget',
          'proteinTargetGrams',
          'carbsTargetGrams',
          'fatTargetGrams',
          'waterTargetLiters',
          'waterReminderTimes',
          'clinicalSummary',
          'avoidList',
          'dailyMeals',
          'weeklyRotations',
        ],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as Omit<
    DietPlan,
    'id' | 'cycleDurationDays' | 'cycleStartDate' | 'cycleEndDate' | 'status' | 'generatedAt'
  > & {
    dailyMeals: Array<Omit<DietPlan['dailyMeals'][number], 'id'>>;
  };

  const today = getTodayDateStr();
  return {
    id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    planTitle: parsed.planTitle || `${patient.packageName} Protocol`,
    cycleDurationDays: 30,
    cycleStartDate: today,
    cycleEndDate: addDaysDateStr(today, 29),
    dailyCaloriesTarget: parsed.dailyCaloriesTarget,
    proteinTargetGrams: parsed.proteinTargetGrams,
    carbsTargetGrams: parsed.carbsTargetGrams,
    fatTargetGrams: parsed.fatTargetGrams,
    waterTargetLiters: parsed.waterTargetLiters || 3.0,
    waterReminderTimes:
      parsed.waterReminderTimes?.length > 0
        ? parsed.waterReminderTimes
        : ['08:00', '10:30', '12:30', '15:00', '17:30', '19:30', '21:00'],
    clinicalSummary: parsed.clinicalSummary,
    avoidList: parsed.avoidList ?? [],
    dailyMeals: (parsed.dailyMeals ?? []).map((meal, index) => ({
      ...meal,
      id: `slot_${index + 1}_${Math.random().toString(36).slice(2, 6)}`,
    })),
    weeklyRotations: parsed.weeklyRotations ?? [],
    status: 'pending_approval',
    generatedAt: new Date().toISOString(),
  };
}

export interface PhotoVerificationResult {
  isFoodPhoto: boolean;
  complianceMatch: 'matched' | 'partial' | 'off_plan';
  detectedItems: string[];
  estimatedCalories: number;
  feedbackMessage: string;
}

export async function verifyMealPhotoWithAI(
  patient: PatientRecord,
  mealLog: DailyMealLog,
  imageBase64: string,
  mimeType: string
): Promise<PhotoVerificationResult> {
  if (!hasGeminiKey()) {
    // No AI available: accept the photo so the meal is marked Completed.
    return {
      isFoodPhoto: true,
      complianceMatch: 'matched',
      detectedItems: [],
      estimatedCalories: mealLog.plannedCalories,
      feedbackMessage: 'Your meal has been recorded. Please continue to follow your plan.',
    };
  }
  const ai = getGeminiClient();

  const scheduledSlot = patient.dietPlan?.dailyMeals.find(
    (m) => m.id === mealLog.mealSlotId
  );

  const prompt = [
    `Inspect this image submitted by patient ${patient.fullName} on WhatsApp for their scheduled meal.`,
    `Scheduled Slot: ${mealLog.slotName} at ${mealLog.scheduledTime}`,
    `Approved Meal Title: ${mealLog.plannedTitle}`,
    `Approved Items: ${scheduledSlot ? scheduledSlot.items.join(', ') : mealLog.plannedTitle}`,
    `Target Calories: ${mealLog.plannedCalories} kcal`,
    `Dietary Preference: ${patient.dietaryPreference}`,
    `Medical Conditions: ${patient.medicalConditions || 'None'}`,
    ``,
    `Rules:`,
    `1. Set isFoodPhoto = true ONLY if the photo actually depicts real food, a meal plate, or a beverage. If it is a blank screen, random object, selfie without food, text screenshot, or unclear non-food image, set isFoodPhoto = false.`,
    `2. Compare the food visible in the photo against the doctor-approved meal. Choose complianceMatch: "matched", "partial", or "off_plan".`,
    `3. Write a concise, encouraging 2-3 sentence WhatsApp reply in friendly clinical tone explaining what you spotted and any quick tip.`,
  ].join('\n');

  const response = await generateWithRetry(ai, {
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: imageBase64,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isFoodPhoto: { type: Type.BOOLEAN },
          complianceMatch: {
            type: Type.STRING,
            enum: ['matched', 'partial', 'off_plan'],
          },
          detectedItems: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          estimatedCalories: { type: Type.INTEGER },
          feedbackMessage: { type: Type.STRING },
        },
        required: [
          'isFoodPhoto',
          'complianceMatch',
          'detectedItems',
          'estimatedCalories',
          'feedbackMessage',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as PhotoVerificationResult;
  return parsed;
}

export async function generateWhatsAppDietGuidance(
  patient: PatientRecord,
  intent: 'skip_meal' | 'cheat_day' | 'eating_out' | 'chat',
  userText: string,
  recentMessages: WhatsAppMessage[]
): Promise<{ replyText: string; eventSummary: string }> {
  if (!hasGeminiKey()) {
    return {
      replyText:
        'Thank you for your message. Your care team will review it and get back to you.\n\n' +
        'Meanwhile, please continue to send a photo of each meal in this chat so it can be marked as *Completed*.',
      eventSummary: `Patient message (${intent}): ${userText.slice(0, 120)}`,
    };
  }
  const ai = getGeminiClient();

  const plan = patient.dietPlan;
  const planContext = plan
    ? `Approved Plan: ${plan.planTitle} (${plan.dailyCaloriesTarget} kcal/day, Water target ${plan.waterTargetLiters}L).\nMeals:\n${plan.dailyMeals
        .map((m) => `- ${m.scheduledTime} ${m.slotName}: ${m.title} (${m.items.join(', ')}) [${m.calories} kcal]`)
        .join('\n')}\nAvoid: ${plan.avoidList.join(', ')}`
    : 'Plan is currently awaiting doctor approval.';

  const historyContext = recentMessages
    .slice(-6)
    .map((m) => `${m.sender.toUpperCase()}: ${m.text}`)
    .join('\n');

  const intentDirective =
    intent === 'skip_meal'
      ? 'The patient indicated they MISSED / SKIPPED a meal ("Meal skip hua"). Tell them immediately what light, balanced recovery option to eat now or how to adjust their next scheduled meal without overeating or causing blood sugar dips.'
      : intent === 'cheat_day'
        ? 'The patient indicated they had or are having a CHEAT DAY / CHEAT MEAL. Respond immediately without guilt: give concrete portion-control limits, hydration target, and exact dinner/next-day reset swaps aligned with their monthly plan.'
        : intent === 'eating_out'
          ? 'The patient indicated they are EATING OUT ("Bahar ja rahe hai"). Immediately give 3-4 specific restaurant/street-food ordering choices aligned with their dietary preference and medical conditions, plus what to avoid.'
          : 'Respond helpfully as Nutriz Clinical WhatsApp Assistant. IMPORTANT: If the patient claims they ate or finished a meal without attaching a photo, remind them politely that meals are only marked Completed once they send a meal photo.';

  const prompt = [
    `Patient: ${patient.fullName} (${patient.age}y, ${patient.dietaryPreference}, Medical: ${patient.medicalConditions || 'None'})`,
    planContext,
    `Recent WhatsApp context:\n${historyContext}`,
    `Intent: ${intent}`,
    `Patient message: "${userText}"`,
    intentDirective,
    `Respond in clear WhatsApp style (warm, concise bullet points, Hinglish-friendly if user wrote in Hindi/Hinglish, otherwise clear English).`,
  ].join('\n\n');

  const response = await generateWithRetry(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are Nutriz AI on WhatsApp, supporting patients on doctor-approved monthly diet plans. Give fast, safe, practical nutrition advice and remind patients to send meal photos to mark meals completed.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          replyText: { type: Type.STRING },
          eventSummary: {
            type: Type.STRING,
            description: 'Short 1-line clinical summary for the doctor monthly report.',
          },
        },
        required: ['replyText', 'eventSummary'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    replyText: string;
    eventSummary: string;
  };
  return {
    replyText: parsed.replyText,
    eventSummary: parsed.eventSummary,
  };
}
