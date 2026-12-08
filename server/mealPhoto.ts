import type { DailyMealLog, PatientRecord, WhatsAppMessage } from '../src/types.ts';
import { verifyMealPhotoWithAI, type PhotoVerificationResult } from './ai.ts';
import { buildPhotoNotAcceptedText, buildPhotoVerifiedText } from './messageFormat.ts';
import { ensureTodayMealLogs, getNowMinutesInAppZone, getStore, getTodayDateStr, saveStore } from './store.ts';
import { dispatchWhatsAppMessage } from './whatsapp.ts';

function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

/**
 * Same meal choice the in-app upload uses when a slot is selected.
 * With no slot id (a WhatsApp photo), pick the latest meal that is already due today
 * and still pending. If nothing is due yet, use the next pending slot.
 */
export function findMealLogForPhoto(patient: PatientRecord, mealLogId?: string): DailyMealLog | null {
  ensureTodayMealLogs(patient);
  if (mealLogId) {
    const explicit = patient.mealLogs.find((meal) => meal.id === mealLogId);
    if (explicit) return explicit;
  }

  const today = getTodayDateStr();
  const pending = patient.mealLogs.filter(
    (meal) =>
      meal.date === today &&
      meal.status !== 'completed_photo_verified' &&
      meal.status !== 'skipped'
  );
  if (pending.length === 0) return null;

  // The meal the patient just confirmed with "Yes, completed" gets the photo first.
  const confirmed = pending
    .filter((meal) => meal.patientResponse === 'yes' && meal.patientResponseAt)
    .sort((a, b) => Date.parse(b.patientResponseAt!) - Date.parse(a.patientResponseAt!));
  if (confirmed.length > 0) return confirmed[0];

  const nowMinutes = getNowMinutesInAppZone();
  const due = pending
    .map((meal) => ({ meal, minutes: parseTimeToMinutes(meal.scheduledTime) }))
    .filter((item): item is { meal: DailyMealLog; minutes: number } => {
      return item.minutes !== null && item.minutes <= nowMinutes;
    })
    .sort((a, b) => b.minutes - a.minutes);

  return due.length > 0 ? due[0].meal : pending[0];
}

export interface MealPhotoSubmission {
  verified: boolean;
  patientMsg: WhatsAppMessage;
  reply: WhatsAppMessage;
  verdict?: PhotoVerificationResult;
  mealLog: DailyMealLog;
}

/** Marks the meal Completed the same way an in-app photo upload does, and replies on WhatsApp. */
export async function submitMealPhoto(params: {
  patient: PatientRecord;
  mealLog: DailyMealLog;
  base64Data: string;
  mimeType: string;
  imageDataUrl: string;
  caption?: string;
  externalMessageId?: string;
}): Promise<MealPhotoSubmission> {
  const { patient, mealLog } = params;
  const patientMsg = await dispatchWhatsAppMessage({
    patient,
    sender: 'patient',
    category: 'photo_submission',
    text: params.caption
      ? `${params.caption} (${mealLog.slotName})`
      : `Meal photo submitted for ${mealLog.slotName} (${mealLog.scheduledTime})`,
    imageUrl: params.imageDataUrl,
    externalMessageId: params.externalMessageId,
  });

  const verdict = await verifyMealPhotoWithAI(patient, mealLog, params.base64Data, params.mimeType);

  if (!verdict.isFoodPhoto) {
    patient.specialEvents.push({
      id: `ev_${Date.now()}`,
      timestamp: new Date().toISOString(),
      type: 'photo_rejected',
      patientNote: `Submitted non-food image for ${mealLog.slotName}`,
      aiGuidance: verdict.feedbackMessage,
    });
    saveStore();

    const reply = await dispatchWhatsAppMessage({
      patient,
      sender: 'ai',
      category: 'photo_required',
      text: buildPhotoNotAcceptedText({
        patient,
        log: mealLog,
        feedback: verdict.feedbackMessage,
        doctor: getStore().doctors.find((d) => d.id === patient.doctorId),
      }),
      quickActions: [],
    });
    return { verified: false, patientMsg, reply, verdict, mealLog };
  }

  mealLog.status = 'completed_photo_verified';
  mealLog.reReminderAt = undefined;
  mealLog.photoDataUrl = params.imageDataUrl;
  mealLog.photoSubmittedAt = new Date().toISOString();
  mealLog.aiComplianceMatch = verdict.complianceMatch;
  mealLog.aiPhotoVerdict = verdict.detectedItems.length
    ? `${verdict.detectedItems.join(', ')} (~${verdict.estimatedCalories} kcal) — ${verdict.feedbackMessage}`
    : verdict.feedbackMessage;
  saveStore();

  const complianceLabel =
    verdict.complianceMatch === 'matched'
      ? 'On track'
      : verdict.complianceMatch === 'partial'
        ? 'Partly on plan'
        : 'Off plan';

  const reply = await dispatchWhatsAppMessage({
    patient,
    sender: 'ai',
    category: 'photo_verified',
    text: buildPhotoVerifiedText({
      patient,
      log: mealLog,
      detectedItems: verdict.detectedItems,
      estimatedCalories: verdict.estimatedCalories,
      complianceLabel: verdict.detectedItems.length ? complianceLabel : '',
      feedback: verdict.feedbackMessage,
      doctor: getStore().doctors.find((d) => d.id === patient.doctorId),
    }),
    quickActions: [],
  });

  return { verified: true, patientMsg, reply, verdict, mealLog };
}
