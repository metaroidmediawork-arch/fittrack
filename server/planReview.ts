import type { PatientRecord } from '../src/types.ts';
import { deriveRestrictions, findPlanConflicts } from './dietSafety.ts';
import { buildPlanApprovedText } from './messageFormat.ts';
import { ensureTodayMealLogs, getStore, saveStore, type StoredDoctor } from './store.ts';
import { deliverOutbound, dispatchWhatsAppMessage, hasRecentInbound } from './whatsapp.ts';

/**
 * Dietician review on WhatsApp: the AI plan goes to the dietician's phone with
 * Approve / Edit buttons, and the button reply approves the plan or sends the panel link.
 */

const APPROVE_PREFIX = 'plan_approve:';
const EDIT_PREFIX = 'plan_edit:';
const DEFAULT_PANEL_URL = 'https://fittrack-u94t.onrender.com';

function panelUrl(): string {
  return process.env.PUBLIC_APP_URL?.trim() || DEFAULT_PANEL_URL;
}

export interface ApproveOutcome {
  ok: boolean;
  conflicts: ReturnType<typeof findPlanConflicts>;
}

/** Approves the pending plan and tells the patient. Refuses on restriction conflicts unless acknowledged. */
export async function approveDietPlan(
  patient: PatientRecord,
  doctor: StoredDoctor,
  options: { acknowledgeConflicts?: boolean; doctorNotes?: string } = {}
): Promise<ApproveOutcome> {
  const plan = patient.dietPlan;
  if (!plan) return { ok: false, conflicts: [] };
  const conflicts = findPlanConflicts(plan, deriveRestrictions(patient));
  if (conflicts.length > 0 && !options.acknowledgeConflicts) {
    return { ok: false, conflicts };
  }
  if (typeof options.doctorNotes === 'string') plan.doctorNotes = options.doctorNotes;
  if (conflicts.length > 0) {
    plan.doctorNotes =
      `${plan.doctorNotes ? plan.doctorNotes + ' ' : ''}` +
      `[Dietician acknowledged ${conflicts.length} restriction conflict(s) at approval.]`;
  }
  plan.status = 'approved';
  plan.approvedAt = new Date().toISOString();
  ensureTodayMealLogs(patient);
  saveStore();
  await dispatchWhatsAppMessage({
    patient,
    sender: 'system',
    category: 'plan_approved',
    text: buildPlanApprovedText({ patient, doctor }),
    quickActions: [],
  });
  return { ok: true, conflicts };
}

export function buildPlanReviewText(patient: PatientRecord): string {
  const plan = patient.dietPlan!;
  const meals = plan.dailyMeals
    .map((meal) => `• ${meal.scheduledTime} ${meal.slotName}: ${meal.title} (${meal.calories} kcal)`)
    .join('\n');
  return [
    `*New diet plan for review*`,
    `Patient: ${patient.fullName} (${patient.patientCode})`,
    `Plan: ${plan.planTitle}`,
    `Daily: ${plan.dailyCaloriesTarget} kcal | P ${plan.proteinTargetGrams}g | C ${plan.carbsTargetGrams}g | F ${plan.fatTargetGrams}g | Water ${plan.waterTargetLiters} L`,
    '',
    meals,
    plan.avoidList.length > 0 ? `\nAvoid: ${plan.avoidList.join(', ')}` : '',
    '',
    'Approve karo, ya Edit dabake panel me badlav karo.',
  ]
    .filter((line, i, all) => !(line === '' && all[i - 1] === ''))
    .join('\n')
    .slice(0, 1000);
}

async function sendOneReview(patient: PatientRecord, doctor: StoredDoctor): Promise<void> {
  const plan = patient.dietPlan!;
  const result = await deliverOutbound({
    phone: doctor.phone,
    windowOpen: hasRecentInbound([doctor.whatsappLastInboundAt], Date.now()),
    text: buildPlanReviewText(patient),
    buttons: [
      { id: `${APPROVE_PREFIX}${patient.id}`, title: 'Approve ✅' },
      { id: `${EDIT_PREFIX}${patient.id}`, title: 'Not approved / Edit' },
    ],
    // Outside the 24-hour window Meta only allows an approved template; its buttons carry the same ids.
    template: {
      kind: 'plan_review',
      bodyParameters: [patient.fullName, patient.patientCode, plan.planTitle, String(plan.dailyCaloriesTarget)],
      quickReplyPayloads: [`${APPROVE_PREFIX}${patient.id}`, `${EDIT_PREFIX}${patient.id}`],
    },
  });
  console.log(
    `Plan review WhatsApp for ${patient.patientCode} to ${doctor.doctorCode}: ${result.channel}` +
      (result.templateName ? ` template=${result.templateName}` : '') +
      (result.error ? ` error=${result.error}` : '')
  );
}

/** Sends the plan to the dietician right after it is generated: inside the window with buttons, else as a template. */
export async function sendPlanForReview(patient: PatientRecord, doctor: StoredDoctor): Promise<void> {
  if (!patient.dietPlan || patient.dietPlan.status !== 'pending_approval') return;
  if (!doctor.phone) {
    console.log(`Plan review for ${patient.patientCode} skipped: ${doctor.doctorCode} has no WhatsApp number.`);
    return;
  }
  await sendOneReview(patient, doctor);
}

async function replyToDoctor(doctor: StoredDoctor, text: string): Promise<void> {
  await deliverOutbound({ phone: doctor.phone, windowOpen: true, text });
}

/** Handles a WhatsApp message from a dietician. The caller has already opened the 24-hour window. */
export async function handleDoctorMessage(doctor: StoredDoctor, buttonId: string | null): Promise<void> {
  const store = getStore();
  const ownPatient = (id: string) =>
    store.patients.find((p) => p.id === id && p.doctorId === doctor.id);

  if (buttonId?.startsWith(APPROVE_PREFIX)) {
    const patient = ownPatient(buttonId.slice(APPROVE_PREFIX.length));
    if (!patient?.dietPlan || patient.dietPlan.status !== 'pending_approval') {
      await replyToDoctor(doctor, 'Yeh plan ab pending nahi hai (pehle hi approve ho chuka ya badal gaya).');
      return;
    }
    const outcome = await approveDietPlan(patient, doctor);
    if (outcome.ok) {
      await replyToDoctor(doctor, `✅ ${patient.fullName} ka diet plan approve ho gaya. Patient ko bata diya gaya hai.`);
    } else {
      const items = outcome.conflicts.map((c) => `• ${c.item} (${c.restrictionLabel})`).join('\n');
      await replyToDoctor(
        doctor,
        `⚠️ ${patient.fullName} ka plan patient ki restrictions se conflict karta hai:\n${items}\n\nPanel me edit karke approve karo: ${panelUrl()}`
      );
    }
    return;
  }

  if (buttonId?.startsWith(EDIT_PREFIX)) {
    const patient = ownPatient(buttonId.slice(EDIT_PREFIX.length));
    await replyToDoctor(
      doctor,
      `✏️ ${patient ? patient.fullName + ' ka plan' : 'Plan'} abhi approve nahi hua. Dietician panel me edit ya regenerate karo: ${panelUrl()}`
    );
    return;
  }

  const pending = store.patients.filter(
    (p) => p.doctorId === doctor.id && p.dietPlan?.status === 'pending_approval'
  );
  if (pending.length === 0) {
    await replyToDoctor(doctor, 'Abhi koi diet plan review ke liye pending nahi hai.');
    return;
  }
  for (const patient of pending.slice(0, 5)) {
    await sendOneReview(patient, doctor);
  }
}
