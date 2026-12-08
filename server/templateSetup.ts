import { templateNameFor } from './whatsapp.ts';

/**
 * Creates the patient welcome template on the Nutriz WhatsApp Business Account
 * when it does not exist yet. Meta then reviews it (usually minutes to a few hours).
 */

const GRAPH_VERSION = 'v21.0';
const FITTRACK_WABA_ID = '1035522389402307';
/** Another business's account. This app must never create anything there. */
const BLOCKED_WABA_IDS = new Set(['1099378575953941', '109937857953941']);

export const WELCOME_TEMPLATE_BODY =
  'Hi {{1}}, you are now connected with {{2}} on Nutriz. ' +
  'Your dietician {{3}} will review your personalised diet plan. ' +
  'Package: {{4}}. Patient ID: {{5}}. ' +
  'Once the plan is approved, you will receive meal and water reminders on this number.';

const WELCOME_EXAMPLE = ['Rahul', 'Healthy Life Clinic', 'Priya Sharma', 'Monthly Plan (Rs 2999/month)', 'FT-P-1001'];

export function buildWelcomeTemplateRequest(name: string, language: string): unknown {
  return {
    name,
    language,
    category: 'UTILITY',
    components: [
      { type: 'BODY', text: WELCOME_TEMPLATE_BODY, example: { body_text: [WELCOME_EXAMPLE] } },
    ],
  };
}

export const PLAN_REVIEW_TEMPLATE_BODY =
  'New diet plan ready for your review. Patient: {{1}} ({{2}}). Plan: {{3}}. ' +
  'Daily target: {{4}} kcal. Please approve it, or tap Edit to change it in the Nutriz panel.';

const PLAN_REVIEW_EXAMPLE = ['Rahul', 'FT-P-1001', 'Weight Loss Plan', '1600'];

export function buildPlanReviewTemplateRequest(name: string, language: string): unknown {
  return {
    name,
    language,
    category: 'UTILITY',
    components: [
      { type: 'BODY', text: PLAN_REVIEW_TEMPLATE_BODY, example: { body_text: [PLAN_REVIEW_EXAMPLE] } },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'Approve' },
          { type: 'QUICK_REPLY', text: 'Not approved / Edit' },
        ],
      },
    ],
  };
}

export async function ensureWelcomeTemplate(): Promise<void> {
  await ensureTemplate(templateNameFor('welcome'), buildWelcomeTemplateRequest);
  await ensureTemplate(templateNameFor('plan_review'), buildPlanReviewTemplateRequest);
}

async function ensureTemplate(
  name: string,
  build: (name: string, language: string) => unknown
): Promise<void> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const wabaId = process.env.WHATSAPP_WABA_ID?.trim() || FITTRACK_WABA_ID;
  const language = process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || 'en';
  if (!token || !name) return;
  if (BLOCKED_WABA_IDS.has(wabaId)) {
    console.error(`Refusing to create templates on WABA ${wabaId}: it is not the Nutriz account.`);
    return;
  }
  const base = `https://graph.facebook.com/${GRAPH_VERSION}/${wabaId}/message_templates`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  try {
    const existing = await fetch(`${base}?name=${encodeURIComponent(name)}&fields=name,status,language`, { headers });
    const listed = (await existing.json()) as { data?: Array<{ name: string; status: string; language: string }>; error?: { message?: string } };
    if (!existing.ok) {
      console.error(`Template ${name} lookup failed: ${listed.error?.message ?? existing.status}`);
      return;
    }
    const match = listed.data?.find((t) => t.name === name && t.language === language);
    if (match) {
      console.log(`Template ${name} (${language}) status: ${match.status}`);
      return;
    }
    const created = await fetch(base, {
      method: 'POST',
      headers,
      body: JSON.stringify(build(name, language)),
    });
    const result = (await created.json()) as { id?: string; status?: string; error?: { message?: string; error_user_msg?: string } };
    if (!created.ok) {
      console.error(`Template ${name} create failed: ${result.error?.error_user_msg ?? result.error?.message ?? created.status}`);
      return;
    }
    console.log(`Template ${name} created, status: ${result.status ?? 'PENDING'}`);
  } catch (err) {
    console.error('Welcome template setup failed:', err instanceof Error ? err.message : err);
  }
}
