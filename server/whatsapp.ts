import crypto from 'crypto';
import type { DailyMealLog, DoctorAccount, PatientRecord, WhatsAppMessage, WhatsAppMessageCategory } from '../src/types.ts';
import {
  MAX_FOLLOW_UPS_PER_MEAL,
  buildDoctorWelcomeText,
  buildMealReminderText,
  buildPhotoFollowUpText,
  buildWaterReminderText,
  mealButtons,
  mealReminderV1Params,
  mealReminderV2Params,
  phoneToWhatsAppDigits,
  type MealReminderStage,
} from './messageFormat.ts';
import {
  ensureTodayMealLogs,
  getNowMinutesInAppZone,
  getStore,
  getTodayDateStr,
  saveStore,
} from './store.ts';

const DEFAULT_QUICK_ACTIONS = [
  'Meal Skip Hua',
  'Cheat Day',
  'Bahar Ja Rahe Hai',
  'Drank 1 Glass Water',
];

/**
 * C2: Meta webhook ki authenticity check.
 *
 * Meta har webhook POST pe `X-Hub-Signature-256: sha256=<hmac>` bhejta hai,
 * jo app secret se raw body ka HMAC hota hai. Yeh verify kiye bina koi bhi
 * farji payload bhej ke patient records me cheddh-chaad kar sakta tha.
 *
 * Return:
 *  - WHATSAPP_APP_SECRET set hai  -> signature match pe hi true (warna false)
 *  - secret set NAHI hai          -> true + warning (dev/test degrade; Gemini
 *                                    key ki tarah). Production me secret zaroor set karo.
 */
export function verifyWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined
): { ok: boolean; reason: string } {
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!appSecret) {
    return { ok: true, reason: 'no-secret-configured' };
  }
  if (!rawBody || rawBody.length === 0) {
    return { ok: false, reason: 'empty-body' };
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return { ok: false, reason: 'missing-signature' };
  }
  const provided = signatureHeader.slice('sha256='.length).trim();
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(provided, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'signature-mismatch' };
  }
  return { ok: true, reason: 'verified' };
}

const GRAPH_VERSION = 'v21.0';
const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type WhatsAppTemplateKind =
  | 'welcome'
  | 'meal_reminder'
  | 'meal_reminder_v2'
  | 'nudge'
  | 'water'
  | 'doctor_welcome'
  | 'plan_review';

export interface WhatsAppTemplateSend {
  kind: WhatsAppTemplateKind;
  /** Body variables in {{1}}, {{2}}, ... order. Newlines are stripped before Meta sees them. */
  bodyParameters: string[];
  /** Payloads for the template's QUICK_REPLY buttons, in button order. */
  quickReplyPayloads?: string[];
  /** Tried when Meta rejects this template (for example while it is still pending approval). */
  fallback?: WhatsAppTemplateSend;
}

export interface WhatsAppReplyButton {
  id: string;
  title: string;
}

export type WhatsAppDeliveryChannel = 'local_sandbox' | 'meta_cloud_api' | 'meta_template' | 'meta_error';

interface DeliveryResult {
  channel: WhatsAppDeliveryChannel;
  error?: string;
  messageId?: string;
  templateName?: string;
}

const TEMPLATE_ENV: Record<WhatsAppTemplateKind, string> = {
  welcome: 'WHATSAPP_TEMPLATE_WELCOME',
  meal_reminder: 'WHATSAPP_TEMPLATE_MEAL_REMINDER',
  meal_reminder_v2: 'WHATSAPP_TEMPLATE_MEAL_REMINDER_BUTTONS',
  nudge: 'WHATSAPP_TEMPLATE_NUDGE',
  water: 'WHATSAPP_TEMPLATE_WATER',
  doctor_welcome: 'WHATSAPP_TEMPLATE_DOCTOR_WELCOME',
  plan_review: 'WHATSAPP_TEMPLATE_PLAN_REVIEW',
};

/** Used when the env var is not set. Only the newer templates have defaults. */
const TEMPLATE_DEFAULTS: Partial<Record<WhatsAppTemplateKind, string>> = {
  welcome: 'nutriz_patient_welcome',
  plan_review: 'nutriz_plan_review',
  meal_reminder_v2: 'fittrack_meal_reminder_v2',
  doctor_welcome: 'fittrack_doctor_account_update',
};

function metaCredentials(): { token: string; phoneId: string } | null {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token || !phoneId) return null;
  return { token, phoneId };
}

export function getTemplateLanguage(): string {
  return process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || 'en';
}

export function templateNameFor(kind: WhatsAppTemplateKind): string {
  return process.env[TEMPLATE_ENV[kind]]?.trim() || TEMPLATE_DEFAULTS[kind] || '';
}

export function hasRecentInbound(timestamps: (string | undefined)[], nowMs: number): boolean {
  const cutoff = nowMs - SERVICE_WINDOW_MS;
  return timestamps.some((ts) => {
    if (!ts) return false;
    const at = Date.parse(ts);
    return Number.isFinite(at) && at >= cutoff;
  });
}

/** True when this patient sent a WhatsApp message in the last 24 hours (Meta's customer care window). */
export function patientHasOpenServiceWindow(patientId: string, nowMs: number = Date.now()): boolean {
  const cutoff = nowMs - SERVICE_WINDOW_MS;
  return getStore().whatsappMessages.some((message) => {
    if (message.patientId !== patientId || message.sender !== 'patient') return false;
    const sentAt = Date.parse(message.timestamp);
    return Number.isFinite(sentAt) && sentAt >= cutoff;
  });
}

export function sanitizeTemplateParam(value: string): string {
  const cleaned = value.replace(/[\r\n\t]+/g, ' ').replace(/ {5,}/g, '    ').trim();
  return (cleaned || '-').slice(0, 900);
}

export function summarizeMetaError(status: number, raw: string): string {
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string; code?: number; error_subcode?: number };
    };
    const metaError = parsed.error;
    if (metaError?.message) {
      const code = metaError.code != null ? ` code ${metaError.code}` : '';
      const sub = metaError.error_subcode != null ? ` subcode ${metaError.error_subcode}` : '';
      return `Meta ${status}${code}${sub}: ${metaError.message}`.slice(0, 500);
    }
  } catch {
    // Response was not JSON.
  }
  const trimmed = raw.replace(/\s+/g, ' ').trim().slice(0, 300);
  return `Meta ${status}: ${trimmed || 'request rejected'}`;
}

async function postMetaMessage(
  creds: { token: string; phoneId: string },
  body: unknown
): Promise<DeliveryResult> {
  try {
    const resp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${creds.phoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const raw = await resp.text();
    if (!resp.ok) {
      const error = summarizeMetaError(resp.status, raw);
      console.error('Meta WhatsApp API error:', error);
      return { channel: 'meta_error', error };
    }
    let messageId: string | undefined;
    try {
      const parsed = JSON.parse(raw) as { messages?: { id?: string }[] };
      messageId = parsed.messages?.[0]?.id;
    } catch {
      // Meta accepted it; the id is only for logs.
    }
    return { channel: 'meta_cloud_api', messageId };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Meta WhatsApp request failed.';
    console.error('Meta WhatsApp API delivery failed:', error);
    return { channel: 'meta_error', error };
  }
}

function buildTemplatePayload(to: string, template: WhatsAppTemplateSend, name: string): unknown {
  const components: unknown[] = [
    {
      type: 'body',
      parameters: template.bodyParameters.map((value) => ({
        type: 'text',
        text: sanitizeTemplateParam(value),
      })),
    },
  ];
  (template.quickReplyPayloads ?? []).forEach((payload, index) => {
    components.push({
      type: 'button',
      sub_type: 'quick_reply',
      index: String(index),
      parameters: [{ type: 'payload', payload }],
    });
  });
  return {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name,
      language: { code: getTemplateLanguage() },
      components,
    },
  };
}

async function sendTemplateWithFallback(
  creds: { token: string; phoneId: string },
  to: string,
  template: WhatsAppTemplateSend
): Promise<DeliveryResult> {
  const errors: string[] = [];
  let current: WhatsAppTemplateSend | undefined = template;
  while (current) {
    const name = templateNameFor(current.kind);
    if (!name) {
      errors.push(`${TEMPLATE_ENV[current.kind]} is not set`);
    } else {
      const result = await postMetaMessage(creds, buildTemplatePayload(to, current, name));
      if (result.channel === 'meta_cloud_api') {
        return { channel: 'meta_template', messageId: result.messageId, templateName: name };
      }
      errors.push(`${name}: ${result.error ?? 'rejected'}`);
    }
    current = current.fallback;
  }
  return {
    channel: 'meta_error',
    error: `Outside the 24-hour WhatsApp window and no approved template was accepted. ${errors.join(' | ')}`.slice(0, 900),
  };
}

export async function deliverOutbound(params: {
  phone: string;
  /** True when the recipient messaged us in the last 24 hours. */
  windowOpen: boolean;
  text: string;
  template?: WhatsAppTemplateSend;
  buttons?: WhatsAppReplyButton[];
}): Promise<DeliveryResult> {
  const creds = metaCredentials();
  if (!creds) {
    return { channel: 'local_sandbox' };
  }

  const normalizedPhone = phoneToWhatsAppDigits(params.phone);
  if (!normalizedPhone) {
    return {
      channel: 'meta_error',
      error: 'WhatsApp number has no digits, so Meta was not called.',
    };
  }

  if (params.windowOpen) {
    if (params.buttons && params.buttons.length > 0) {
      return postMetaMessage(creds, {
        messaging_product: 'whatsapp',
        to: normalizedPhone,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: params.text.slice(0, 1024) },
          action: {
            buttons: params.buttons.slice(0, 3).map((button) => ({
              type: 'reply',
              reply: { id: button.id.slice(0, 256), title: button.title.slice(0, 20) },
            })),
          },
        },
      });
    }
    return postMetaMessage(creds, {
      messaging_product: 'whatsapp',
      to: normalizedPhone,
      type: 'text',
      text: { body: params.text },
    });
  }

  if (!params.template) {
    const error =
      'Outside the 24-hour WhatsApp window and this message has no approved template. ' +
      'Free-form text was not sent, because Meta would reject it.';
    console.error('Meta WhatsApp template missing:', error);
    return { channel: 'meta_error', error };
  }

  return sendTemplateWithFallback(creds, normalizedPhone, params.template);
}

/** Sends the doctor welcome to the doctor's own phone and records the result on the doctor. */
export async function sendDoctorWelcomeWhatsApp(doctor: DoctorAccount): Promise<DeliveryResult> {
  if (!doctor.phone || !phoneToWhatsAppDigits(doctor.phone)) {
    const result: DeliveryResult = {
      channel: 'meta_error',
      error: 'Doctor has no WhatsApp number saved.',
    };
    doctor.whatsappWelcomeStatus = result.channel;
    doctor.whatsappWelcomeError = result.error;
    saveStore();
    return result;
  }
  const result = await deliverOutbound({
    phone: doctor.phone,
    windowOpen: hasRecentInbound([doctor.whatsappLastInboundAt], Date.now()),
    text: buildDoctorWelcomeText(doctor),
    template: {
      kind: 'doctor_welcome',
      bodyParameters: [doctor.doctorName, doctor.doctorCode, doctor.clinicName],
    },
  });
  doctor.whatsappWelcomeStatus = result.channel;
  doctor.whatsappWelcomeError = result.error;
  if (result.channel !== 'meta_error') {
    doctor.whatsappWelcomeSentAt = new Date().toISOString();
  }
  saveStore();
  console.log(
    `Doctor welcome WhatsApp for ${doctor.doctorCode}: ${result.channel}` +
      (result.messageId ? ` id=${result.messageId}` : '') +
      (result.templateName ? ` template=${result.templateName}` : '') +
      (result.error ? ` error=${result.error}` : '')
  );
  return result;
}

export async function downloadWhatsAppMedia(mediaId: string): Promise<{
  dataUrl: string;
  mimeType: string;
  base64: string;
}> {
  const creds = metaCredentials();
  if (!creds) {
    throw new Error(
      'WHATSAPP_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not set, so the meal photo could not be downloaded from Meta.'
    );
  }

  const metaResp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${creds.token}` },
  });
  const metaRaw = await metaResp.text();
  if (!metaResp.ok) {
    throw new Error(summarizeMetaError(metaResp.status, metaRaw));
  }

  let downloadUrl = '';
  let mimeType = 'image/jpeg';
  try {
    const parsed = JSON.parse(metaRaw) as { url?: string; mime_type?: string };
    downloadUrl = parsed.url?.trim() || '';
    if (parsed.mime_type) mimeType = parsed.mime_type;
  } catch {
    throw new Error('Meta media lookup did not return JSON.');
  }
  if (!downloadUrl) {
    throw new Error('Meta media lookup did not include a download URL.');
  }

  const fileResp = await fetch(downloadUrl, {
    headers: { Authorization: `Bearer ${creds.token}` },
  });
  if (!fileResp.ok) {
    const errText = await fileResp.text();
    throw new Error(summarizeMetaError(fileResp.status, errText));
  }

  const bytes = Buffer.from(await fileResp.arrayBuffer());
  if (bytes.length === 0) {
    throw new Error('Meta returned an empty meal photo.');
  }
  if (bytes.length > 8 * 1024 * 1024) {
    throw new Error('Meal photo is larger than 8MB.');
  }

  const headerType = fileResp.headers.get('content-type')?.split(';')[0]?.trim();
  mimeType = (mimeType || headerType || 'image/jpeg').split(';')[0].trim().toLowerCase();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  if (mimeType !== 'image/jpeg' && mimeType !== 'image/png' && mimeType !== 'image/webp') {
    throw new Error(`Unsupported meal photo type ${mimeType}. Please send a JPG, PNG, or WebP photo.`);
  }

  const base64 = bytes.toString('base64');
  return { dataUrl: `data:${mimeType};base64,${base64}`, mimeType, base64 };
}

export function validateExternalWebhookUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use https://');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('Private or loopback webhook hosts are not allowed.');
  }
  return parsed;
}

async function deliverToGrokBotIfConfigured(params: {
  patient: PatientRecord;
  category: WhatsAppMessageCategory;
  text: string;
}): Promise<boolean> {
  const store = getStore();
  if (!store.grokBotWebhookUrl) {
    return false;
  }
  try {
    const validated = validateExternalWebhookUrl(store.grokBotWebhookUrl);
    const resp = await fetch(validated.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'fittrack_outbound_whatsapp',
        phone: params.patient.whatsappNumber,
        patientCode: params.patient.patientCode,
        patientName: params.patient.fullName,
        category: params.category,
        message: params.text,
        timestamp: new Date().toISOString(),
      }),
    });
    return resp.ok;
  } catch (err) {
    console.warn('Grok Bot outbound webhook delivery failed:', err);
    return false;
  }
}

export async function dispatchWhatsAppMessage(params: {
  patient: PatientRecord;
  sender: 'system' | 'patient' | 'ai';
  category: WhatsAppMessageCategory;
  text: string;
  imageUrl?: string;
  quickActions?: string[];
  /** Business-initiated sends (welcome, reminders, nudges) use this outside the 24-hour window. */
  template?: WhatsAppTemplateSend;
  /** Meta message id (wamid) so a retried webhook is not applied twice. */
  externalMessageId?: string;
  /** Interactive reply buttons inside the 24-hour window (template quick replies outside it). */
  buttons?: WhatsAppReplyButton[];
}): Promise<WhatsAppMessage> {
  const store = getStore();
  let channel: WhatsAppDeliveryChannel | undefined;
  let deliveryError: string | undefined;
  let metaMessageId: string | undefined;
  let templateName: string | undefined;

  if (params.sender !== 'patient') {
    const delivered = await deliverOutbound({
      phone: params.patient.whatsappNumber,
      windowOpen: patientHasOpenServiceWindow(params.patient.id),
      text: params.text,
      template: params.template,
      buttons: params.buttons,
    });
    channel = delivered.channel;
    deliveryError = delivered.error;
    console.log(
      `Outbound WhatsApp ${params.category} to ${params.patient.patientCode}: ${delivered.channel}` +
        (delivered.error ? ` error=${delivered.error}` : '')
    );
    metaMessageId = delivered.messageId;
    templateName = delivered.templateName;
    await deliverToGrokBotIfConfigured({
      patient: params.patient,
      category: params.category,
      text: params.text,
    });
  }

  const msg: WhatsAppMessage = {
    id: `wa_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    patientId: params.patient.id,
    sender: params.sender,
    category: params.category,
    text: params.text,
    imageUrl: params.imageUrl,
    timestamp: new Date().toISOString(),
    quickActions:
      params.sender !== 'patient'
        ? (params.quickActions ??
          (params.buttons?.length ? params.buttons.map((b) => b.title) : DEFAULT_QUICK_ACTIONS))
        : undefined,
    deliveryChannel: channel,
    deliveryError,
    externalMessageId: params.externalMessageId,
    metaMessageId,
    templateName,
    buttons: params.buttons,
  };

  store.whatsappMessages.push(msg);
  saveStore();
  return msg;
}

export function hasProcessedExternalMessage(externalMessageId: string): boolean {
  if (!externalMessageId) return false;
  return getStore().whatsappMessages.some((message) => message.externalMessageId === externalMessageId);
}

function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Sends a structured meal reminder with "Yes, completed" / "No, not yet" buttons.
 * Inside the 24-hour window it is an interactive message; outside it uses fittrack_meal_reminder_v2
 * (quick-reply buttons) and falls back to the older approved template while v2 is pending.
 */
export async function sendMealReminder(params: {
  patient: PatientRecord;
  log: DailyMealLog;
  stage: MealReminderStage;
}): Promise<WhatsAppMessage> {
  const { patient, log, stage } = params;
  const store = getStore();
  const doctor = store.doctors.find((d) => d.id === patient.doctorId);
  const slot = patient.dietPlan?.dailyMeals.find((m) => m.id === log.mealSlotId);
  const buttons = mealButtons(log);
  log.lastReminderAt = new Date().toISOString();
  saveStore();
  return dispatchWhatsAppMessage({
    patient,
    sender: 'system',
    category: stage === 'pre_meal' ? 'meal_reminder_1hr' : 'nudge',
    text: buildMealReminderText({ patient, log, slot, doctor, stage }),
    buttons,
    template: {
      kind: 'meal_reminder_v2',
      bodyParameters: mealReminderV2Params({ patient, log, slot, doctor }),
      quickReplyPayloads: buttons.map((b) => b.id),
      fallback: {
        kind: 'meal_reminder',
        bodyParameters: mealReminderV1Params({ patient, log, slot }),
      },
    },
  });
}

/** How far back an overdue meal still gets follow-ups. Older meals (e.g. plan approved late) stay quiet. */
const FOLLOW_UP_LOOKBACK_MINUTES = 180;

export async function runReminderSchedulerTick(): Promise<{
  remindersSent: number;
  nudgesSent: number;
  waterSent: number;
}> {
  const store = getStore();
  const now = new Date();
  const nowMinutes = getNowMinutesInAppZone(now);
  const today = getTodayDateStr(now);
  const nowMs = now.getTime();

  let remindersSent = 0;
  let nudgesSent = 0;
  let waterSent = 0;
  let storeMutated = false;

  for (const patient of store.patients) {
    if (!patient.dietPlan || patient.dietPlan.status !== 'approved') continue;

    if (ensureTodayMealLogs(patient)) {
      storeMutated = true;
    }

    const doctor = store.doctors.find((d) => d.id === patient.doctorId);
    const todayLogs = patient.mealLogs.filter((l) => l.date === today);
    // One meal message per patient per tick keeps WhatsApp tidy.
    let sentMealMessage = false;

    for (const log of todayLogs) {
      if (sentMealMessage) break;
      if (log.status === 'completed_photo_verified' || log.status === 'skipped') {
        if (log.reReminderAt) {
          log.reReminderAt = undefined;
          storeMutated = true;
        }
        continue;
      }
      const slotMinutes = parseTimeToMinutes(log.scheduledTime);
      if (slotMinutes === null) continue;

      // "No, not yet" re-reminder (persisted, so it survives restarts)
      if (log.reReminderAt) {
        const dueAt = Date.parse(log.reReminderAt);
        if (Number.isFinite(dueAt) && dueAt <= nowMs) {
          log.reReminderAt = undefined;
          log.lastNudgeAt = now.toISOString();
          if (log.status === 'scheduled') log.status = 'reminder_sent';
          storeMutated = true;
          nudgesSent++;
          sentMealMessage = true;
          await sendMealReminder({ patient, log, stage: 're_reminder' });
        }
        // While a re-reminder is pending, no other follow-up for this meal.
        continue;
      }

      // 1-Hour-Before Meal Reminder
      if (
        !log.preMealReminderSentAt &&
        nowMinutes >= slotMinutes - 60 &&
        nowMinutes < slotMinutes
      ) {
        log.preMealReminderSentAt = now.toISOString();
        log.status = 'reminder_sent';
        storeMutated = true;
        remindersSent++;
        sentMealMessage = true;
        await sendMealReminder({ patient, log, stage: 'pre_meal' });
        continue;
      }

      // Overdue follow-up until a meal photo arrives (capped, and only for recent meals)
      if (nowMinutes >= slotMinutes && nowMinutes - slotMinutes <= FOLLOW_UP_LOOKBACK_MINUTES) {
        if (log.nudgeCount >= MAX_FOLLOW_UPS_PER_MEAL) continue;
        if (log.patientResponse === 'no') continue; // patient chose the 30-minute re-reminder path
        const lastNudgeMs = log.lastNudgeAt ? new Date(log.lastNudgeAt).getTime() : 0;
        const lastReminderMs = log.lastReminderAt ? new Date(log.lastReminderAt).getTime() : 0;
        const lastTouch = Math.max(lastNudgeMs, lastReminderMs);
        const thirtyMinElapsed = nowMs - lastTouch >= 30 * 60 * 1000;
        if (!thirtyMinElapsed) continue;

        log.nudgeCount += 1;
        log.lastNudgeAt = now.toISOString();
        log.status = 'overdue_nudging';
        storeMutated = true;
        nudgesSent++;
        sentMealMessage = true;

        if (log.patientResponse === 'yes') {
          // Patient already said they ate; only the photo is missing.
          await dispatchWhatsAppMessage({
            patient,
            sender: 'system',
            category: 'photo_required',
            text: buildPhotoFollowUpText(patient, log, doctor),
            quickActions: [],
            template: {
              kind: 'nudge',
              bodyParameters: [
                patient.fullName,
                String(log.nudgeCount),
                log.slotName,
                log.scheduledTime,
                doctor ? doctor.doctorName : 'your Doctor',
              ],
            },
          });
        } else {
          await sendMealReminder({ patient, log, stage: 'follow_up' });
        }
      }
    }

    // Water Reminders
    for (const waterTime of patient.dietPlan.waterReminderTimes) {
      if (patient.waterRemindersSentToday.includes(waterTime)) continue;
      const wMinutes = parseTimeToMinutes(waterTime);
      if (wMinutes === null) continue;
      if (nowMinutes >= wMinutes && nowMinutes < wMinutes + 20) {
        patient.waterRemindersSentToday.push(waterTime);
        storeMutated = true;
        waterSent++;
        await dispatchWhatsAppMessage({
          patient,
          sender: 'system',
          category: 'water_reminder',
          text: buildWaterReminderText(patient, doctor),
          template: {
            kind: 'water',
            bodyParameters: [
              patient.fullName,
              String(patient.dietPlan.waterTargetLiters),
              String(patient.waterGlassesToday),
            ],
          },
        });
      }
    }
  }

  if (storeMutated) {
    saveStore();
  }

  return { remindersSent, nudgesSent, waterSent };
}
