import type { DailyMealLog, PatientRecord } from '../src/types.ts';
import {
  MAX_RE_REMINDERS_PER_MEAL,
  MEAL_NO_PREFIX,
  MEAL_NO_TITLE,
  MEAL_YES_PREFIX,
  MEAL_YES_TITLE,
  RE_REMINDER_DELAY_MS,
  buildAlreadyCompletedText,
  buildPhotoRequestText,
  buildReReminderLimitText,
  buildReReminderScheduledText,
  formatTime12h,
} from './messageFormat.ts';
import { getAppTimeZone, getStore, getTodayDateStr, saveStore } from './store.ts';
import { dispatchWhatsAppMessage } from './whatsapp.ts';

export type MealAnswer = 'yes' | 'no';

/** Reads a reply-button id/payload or a typed answer. Returns null when it is not a meal answer. */
export function parseMealAnswer(idOrText: string): { answer: MealAnswer; mealLogId?: string } | null {
  const raw = idOrText.trim();
  if (raw.startsWith(MEAL_YES_PREFIX)) return { answer: 'yes', mealLogId: raw.slice(MEAL_YES_PREFIX.length) };
  if (raw.startsWith(MEAL_NO_PREFIX)) return { answer: 'no', mealLogId: raw.slice(MEAL_NO_PREFIX.length) };
  const lower = raw.toLowerCase().replace(/[.!]+$/g, '').trim();
  if (lower === MEAL_YES_TITLE.toLowerCase() || ['yes', 'haan', 'han', 'ha', 'done', 'yes completed'].includes(lower)) {
    return { answer: 'yes' };
  }
  if (lower === MEAL_NO_TITLE.toLowerCase() || ['no', 'nahi', 'nhi', 'not yet', 'no not yet'].includes(lower)) {
    return { answer: 'no' };
  }
  return null;
}

/** Meal the answer refers to: the exact log from the button, else the most recently reminded pending meal today. */
function resolveMealLog(patient: PatientRecord, mealLogId?: string): DailyMealLog | null {
  if (mealLogId) {
    const exact = patient.mealLogs.find((log) => log.id === mealLogId);
    if (exact) return exact;
  }
  const today = getTodayDateStr();
  const candidates = patient.mealLogs
    .filter(
      (log) =>
        log.date === today &&
        log.status !== 'completed_photo_verified' &&
        log.status !== 'skipped' &&
        (log.lastReminderAt || log.preMealReminderSentAt || log.lastNudgeAt)
    )
    .sort((a, b) => {
      const at = Date.parse(a.lastReminderAt || a.lastNudgeAt || a.preMealReminderSentAt || '') || 0;
      const bt = Date.parse(b.lastReminderAt || b.lastNudgeAt || b.preMealReminderSentAt || '') || 0;
      return bt - at;
    });
  return candidates[0] ?? null;
}

function timeLabel(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: getAppTimeZone(),
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(date)
    .toUpperCase();
}

/**
 * Handles "Yes, completed" / "No, not yet". The patient's tap is stored first so the reply goes inside
 * the 24-hour window. Returns false when no meal could be matched (caller falls back to normal chat).
 */
export async function handleMealAnswer(params: {
  patient: PatientRecord;
  answer: MealAnswer;
  mealLogId?: string;
  displayText: string;
  externalMessageId?: string;
}): Promise<{ handled: boolean; action?: 'photo_requested' | 're_reminder_scheduled' | 'limit_reached' | 'already_completed'; reReminderAt?: string; mealLogId?: string }> {
  const { patient, answer } = params;
  const log = resolveMealLog(patient, params.mealLogId);
  if (!log) {
    console.log(`Meal answer "${answer}" from ${patient.patientCode}: no reminded meal found today, treated as chat.`);
    return { handled: false };
  }

  const doctor = getStore().doctors.find((d) => d.id === patient.doctorId);

  await dispatchWhatsAppMessage({
    patient,
    sender: 'patient',
    category: 'chat',
    text: `${params.displayText} (${log.slotName}, ${formatTime12h(log.scheduledTime)})`,
    externalMessageId: params.externalMessageId,
  });

  if (log.status === 'completed_photo_verified') {
    await dispatchWhatsAppMessage({
      patient,
      sender: 'ai',
      category: 'chat',
      text: buildAlreadyCompletedText(patient, log, doctor),
      quickActions: [],
    });
    return { handled: true, action: 'already_completed', mealLogId: log.id };
  }

  const now = new Date();
  log.patientResponse = answer;
  log.patientResponseAt = now.toISOString();

  if (answer === 'yes') {
    log.reReminderAt = undefined;
    // Give the patient time to send the photo before any photo follow-up.
    log.lastNudgeAt = now.toISOString();
    saveStore();
    await dispatchWhatsAppMessage({
      patient,
      sender: 'ai',
      category: 'photo_required',
      text: buildPhotoRequestText(patient, log, doctor),
      quickActions: [],
    });
    return { handled: true, action: 'photo_requested', mealLogId: log.id };
  }

  const used = log.reReminderCount ?? 0;
  if (used >= MAX_RE_REMINDERS_PER_MEAL) {
    log.reReminderAt = undefined;
    saveStore();
    await dispatchWhatsAppMessage({
      patient,
      sender: 'ai',
      category: 'chat',
      text: buildReReminderLimitText(patient, log, doctor),
      quickActions: [],
    });
    return { handled: true, action: 'limit_reached', mealLogId: log.id };
  }

  const at = new Date(now.getTime() + RE_REMINDER_DELAY_MS);
  log.reReminderAt = at.toISOString();
  log.reReminderCount = used + 1;
  log.lastNudgeAt = now.toISOString();
  saveStore();
  await dispatchWhatsAppMessage({
    patient,
    sender: 'ai',
    category: 'chat',
    text: buildReReminderScheduledText(
      patient,
      log,
      timeLabel(at),
      MAX_RE_REMINDERS_PER_MEAL - log.reReminderCount,
      doctor
    ),
    quickActions: [],
  });
  return { handled: true, action: 're_reminder_scheduled', reReminderAt: log.reReminderAt, mealLogId: log.id };
}
