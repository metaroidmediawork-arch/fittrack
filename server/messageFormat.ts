import type { DailyMealLog, DoctorAccount, MealSlot, PatientRecord } from '../src/types.ts';

/** Reply button ids. The meal log id follows the colon so a tap maps to the exact meal. */
export const MEAL_YES_PREFIX = 'meal_yes:';
export const MEAL_NO_PREFIX = 'meal_no:';
export const MEAL_YES_TITLE = 'Yes, completed';
export const MEAL_NO_TITLE = 'No, not yet';
export const MAX_RE_REMINDERS_PER_MEAL = 3;
export const RE_REMINDER_DELAY_MS = 30 * 60 * 1000;
export const MAX_FOLLOW_UPS_PER_MEAL = 3;

export function mealButtons(log: DailyMealLog): { id: string; title: string }[] {
  return [
    { id: `${MEAL_YES_PREFIX}${log.id}`, title: MEAL_YES_TITLE },
    { id: `${MEAL_NO_PREFIX}${log.id}`, title: MEAL_NO_TITLE },
  ];
}

export function firstName(fullName: string): string {
  const clean = fullName.trim().replace(/\s+/g, ' ');
  if (!clean) return 'there';
  const first = clean.split(' ')[0];
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** "Dr. Sagar Madane, Madane Clinic" */
export function signOff(doctor: Pick<DoctorAccount, 'doctorName' | 'clinicName'> | undefined): string {
  if (!doctor) return 'Your FitTrack care team';
  return `${doctor.doctorName}, ${doctor.clinicName}`;
}

function signOffBlock(doctor: Pick<DoctorAccount, 'doctorName' | 'clinicName'> | undefined): string {
  if (!doctor) return 'Regards,\nYour FitTrack care team';
  return `Regards,\n${doctor.doctorName}\n${doctor.clinicName}`;
}

/** 13:00 -> 1:00 PM */
export function formatTime12h(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return hhmm;
  const h = Number(match[1]);
  const m = match[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${suffix}`;
}

export type MealReminderStage = 'pre_meal' | 'follow_up' | 're_reminder';

export function buildMealReminderText(params: {
  patient: PatientRecord;
  log: DailyMealLog;
  slot?: MealSlot;
  doctor?: DoctorAccount;
  stage: MealReminderStage;
}): string {
  const { patient, log, slot, doctor, stage } = params;
  const time = formatTime12h(log.scheduledTime);
  const items = slot?.items?.length ? slot.items : [log.plannedTitle];
  const intro =
    stage === 'pre_meal'
      ? `This is a reminder for your *${log.slotName}*, scheduled at *${time}*.`
      : stage === 're_reminder'
        ? `As requested, here is your reminder again for *${log.slotName}* (scheduled at ${time}).`
        : `Your *${log.slotName}* (scheduled at ${time}) is not marked as completed yet.`;

  const lines = [
    `Hello ${firstName(patient.fullName)},`,
    '',
    intro,
    '',
    `*Planned meal:* ${log.plannedTitle}`,
    ...items.map((item) => `• ${item}`),
    `*Calories:* ${log.plannedCalories} kcal`,
  ];
  if (slot?.portionNote?.trim()) lines.push(`*Portion:* ${slot.portionNote.trim()}`);
  if (slot?.prepReminderNote?.trim()) {
    lines.push('', `*Note:* ${slot.prepReminderNote.trim()}`);
  }
  lines.push('', 'Have you completed this meal? Please tap an option below.', '', signOffBlock(doctor));
  return lines.join('\n');
}

/** Template body params for fittrack_meal_reminder_v2 (7 params, no newlines). */
export function mealReminderV2Params(params: {
  patient: PatientRecord;
  log: DailyMealLog;
  slot?: MealSlot;
  doctor?: DoctorAccount;
}): string[] {
  const { patient, log, slot, doctor } = params;
  const items = slot?.items?.length ? slot.items.join(', ') : log.plannedTitle;
  return [
    firstName(patient.fullName),
    log.slotName,
    formatTime12h(log.scheduledTime),
    log.plannedTitle,
    items,
    String(log.plannedCalories),
    signOff(doctor),
  ];
}

/** Template body params for the older approved fittrack_meal_reminder (5 params). */
export function mealReminderV1Params(params: { patient: PatientRecord; log: DailyMealLog; slot?: MealSlot }): string[] {
  const { patient, log, slot } = params;
  const items = slot?.items?.length ? slot.items.join(', ') : log.plannedTitle;
  return [
    firstName(patient.fullName),
    log.slotName,
    log.scheduledTime,
    `${log.plannedTitle}: ${items}`,
    String(log.plannedCalories),
  ];
}

export function buildPhotoRequestText(patient: PatientRecord, log: DailyMealLog, doctor?: DoctorAccount): string {
  return [
    `Thank you, ${firstName(patient.fullName)}.`,
    '',
    `Please upload a clear photo of your *${log.slotName}* plate in this chat. Tap the camera or attachment icon below and send the photo.`,
    '',
    'Your meal will be marked as *Completed* in your FitTrack panel as soon as the photo is received.',
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function buildPhotoFollowUpText(patient: PatientRecord, log: DailyMealLog, doctor?: DoctorAccount): string {
  return [
    `Hello ${firstName(patient.fullName)},`,
    '',
    `We are still waiting for the photo of your *${log.slotName}* (${formatTime12h(log.scheduledTime)}). Please send it in this chat so the meal can be marked as *Completed*.`,
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function buildReReminderScheduledText(
  patient: PatientRecord,
  log: DailyMealLog,
  atLabel: string,
  remaining: number,
  doctor?: DoctorAccount
): string {
  return [
    `Noted, ${firstName(patient.fullName)}.`,
    '',
    `We will remind you about your *${log.slotName}* again at *${atLabel}*.` +
      (remaining <= 0 ? ' This will be the last reminder for this meal today.' : ''),
    '',
    'Once you have eaten, please send a photo of your plate in this chat.',
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function buildReReminderLimitText(patient: PatientRecord, log: DailyMealLog, doctor?: DoctorAccount): string {
  return [
    `Noted, ${firstName(patient.fullName)}.`,
    '',
    `You have reached the reminder limit for your *${log.slotName}* today, so we will not send further reminders for this meal.`,
    'If you eat it later, please send a photo of your plate here. If you are skipping this meal, simply reply "skip".',
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function buildAlreadyCompletedText(patient: PatientRecord, log: DailyMealLog, doctor?: DoctorAccount): string {
  return [
    `Thank you, ${firstName(patient.fullName)}.`,
    '',
    `Your *${log.slotName}* is already marked as *Completed*. No further action is needed.`,
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function buildDoctorWelcomeText(doctor: DoctorAccount): string {
  return [
    `Hello ${doctor.doctorName},`,
    '',
    'Welcome to *FitTrack by Grok*. Your dietician account is now active.',
    '',
    `*Clinic:* ${doctor.clinicName}`,
    `*Dietician ID:* ${doctor.doctorCode}`,
    doctor.city ? `*City:* ${doctor.city}` : '',
    '',
    'You can now sign in to the dietician panel with this Dietician ID to add patients, review AI diet plans and track meal compliance. Patient updates for your clinic will be shared on this WhatsApp number.',
    '',
    'Regards,',
    'FitTrack by Grok',
  ]
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n');
}

export function buildPatientWelcomeText(params: {
  patient: PatientRecord;
  doctor: DoctorAccount;
}): string {
  const { patient, doctor } = params;
  return [
    `Hello ${firstName(patient.fullName)},`,
    '',
    `Welcome to *FitTrack by Grok*. You are now connected with *${doctor.clinicName}*.`,
    '',
    `*Doctor:* ${doctor.doctorName}`,
    `*Package:* ${patient.packageName} (Rs ${patient.packagePriceInr}/month)`,
    `*Patient code:* ${patient.patientCode}`,
    '',
    `Your personalised diet plan is being prepared and will be reviewed by ${doctor.doctorName}. Once it is approved, you will receive meal and water reminders on this WhatsApp number.`,
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function buildPlanApprovedText(params: { patient: PatientRecord; doctor: DoctorAccount }): string {
  const { patient, doctor } = params;
  const plan = patient.dietPlan!;
  const schedule = plan.dailyMeals.map(
    (m) => `• ${formatTime12h(m.scheduledTime)}: ${m.slotName} (${m.title}, ${m.calories} kcal)`
  );
  return [
    `Hello ${firstName(patient.fullName)},`,
    '',
    `${doctor.doctorName} has approved your diet plan: *${plan.planTitle}*.`,
    '',
    `*Daily target:* ${plan.dailyCaloriesTarget} kcal`,
    `*Water target:* ${plan.waterTargetLiters} L`,
    '',
    '*Daily schedule:*',
    ...schedule,
    '',
    '*How it works:*',
    '1. You will receive a reminder before every meal.',
    '2. Tap "Yes, completed" or "No, not yet" on each reminder.',
    '3. Send a photo of your plate to mark the meal as Completed.',
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function buildWaterReminderText(patient: PatientRecord, doctor?: DoctorAccount): string {
  const plan = patient.dietPlan;
  return [
    `Hello ${firstName(patient.fullName)},`,
    '',
    'This is your hydration reminder. Please drink one glass (250 ml) of water now.',
    '',
    `*Daily target:* ${plan?.waterTargetLiters ?? 3} L`,
    `*Logged today:* ${patient.waterGlassesToday} glass(es)`,
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function buildPhotoVerifiedText(params: {
  patient: PatientRecord;
  log: DailyMealLog;
  detectedItems: string[];
  estimatedCalories: number;
  complianceLabel: string;
  feedback: string;
  doctor?: DoctorAccount;
}): string {
  const { patient, log, detectedItems, estimatedCalories, complianceLabel, feedback, doctor } = params;
  const lines = [
    `Thank you, ${firstName(patient.fullName)}. Your photo has been received.`,
    '',
    `*${log.slotName}:* Completed`,
  ];
  if (detectedItems.length) {
    lines.push(`*Detected:* ${detectedItems.join(', ')} (approx. ${estimatedCalories} kcal)`);
  }
  if (complianceLabel) lines.push(`*Plan match:* ${complianceLabel}`);
  if (feedback.trim()) lines.push('', feedback.trim());
  lines.push('', signOffBlock(doctor));
  return lines.join('\n');
}

export function buildPhotoNotAcceptedText(params: {
  patient: PatientRecord;
  log: DailyMealLog;
  feedback: string;
  doctor?: DoctorAccount;
}): string {
  const { patient, log, feedback, doctor } = params;
  return [
    `Hello ${firstName(patient.fullName)},`,
    '',
    `We could not accept this photo for your *${log.slotName}*, so the meal is still pending.`,
    feedback ? `Reason: ${feedback}` : '',
    '',
    'Please send a clear photo of your meal plate.',
    '',
    signOffBlock(doctor),
  ]
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n');
}

export function buildGenericAckText(patient: PatientRecord, doctor?: DoctorAccount): string {
  return [
    `Thank you for your message, ${firstName(patient.fullName)}.`,
    '',
    `Your care team at ${doctor?.clinicName ?? 'the clinic'} will review it. Meanwhile, please continue to send a photo of each meal so it can be marked as Completed.`,
    '',
    signOffBlock(doctor),
  ].join('\n');
}

export function phoneToWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '').replace(/^0+/, '');
  // Indian numbers are often saved without the country code.
  if (digits.length === 10) return `91${digits}`;
  return digits;
}
