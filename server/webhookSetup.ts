/**
 * Points the FitTrack Meta app's WhatsApp webhook at this server, so nobody has to paste the
 * verify token by hand. Uses the app access token (app id | app secret) the server already holds.
 */

const GRAPH_VERSION = 'v21.0';
const FITTRACK_APP_ID = '2008098703496725';
const BLOCKED_APP_IDS = new Set(['2567829073731486']);
const DEFAULT_PUBLIC_URL = 'https://fittrack-u94t.onrender.com';
const WEBHOOK_PATH = '/api/webhooks/whatsapp';
const FIELDS = [
  'messages',
  'message_template_status_update',
  'message_template_quality_update',
  'account_alerts',
  'account_review_update',
  'account_update',
  'phone_number_name_update',
  'phone_number_quality_update',
  'security',
  'calls',
];

interface Subscription {
  object: string;
  callback_url: string;
  active: boolean;
}

export async function ensureWebhookSubscription(): Promise<void> {
  const appId = process.env.WHATSAPP_APP_ID?.trim() || FITTRACK_APP_ID;
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  if (!appSecret || !verifyToken) return;
  if (BLOCKED_APP_IDS.has(appId)) {
    console.error(`Refusing to change webhooks on app ${appId}: it is not the FitTrack app.`);
    return;
  }
  const callbackUrl = `${(process.env.PUBLIC_APP_URL?.trim() || DEFAULT_PUBLIC_URL).replace(/\/$/, '')}${WEBHOOK_PATH}`;
  const base = `https://graph.facebook.com/${GRAPH_VERSION}/${appId}/subscriptions`;
  const auth = `access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`;
  try {
    const current = await fetch(`${base}?${auth}`);
    const listed = (await current.json()) as { data?: Subscription[]; error?: { message?: string } };
    if (!current.ok) {
      console.error(`Webhook lookup failed: ${listed.error?.message ?? current.status}`);
      return;
    }
    const existing = listed.data?.find((s) => s.object === 'whatsapp_business_account');
    if (existing?.callback_url === callbackUrl && existing.active) {
      console.log(`WhatsApp webhook already points at ${callbackUrl}`);
      return;
    }
    const body = new URLSearchParams({
      object: 'whatsapp_business_account',
      callback_url: callbackUrl,
      verify_token: verifyToken,
      fields: FIELDS.join(','),
    });
    const updated = await fetch(`${base}?${auth}`, { method: 'POST', body });
    const result = (await updated.json()) as { success?: boolean; error?: { message?: string } };
    if (!updated.ok || !result.success) {
      console.error(`Webhook update failed: ${result.error?.message ?? updated.status}`);
      return;
    }
    console.log(`WhatsApp webhook now points at ${callbackUrl} (was ${existing?.callback_url ?? 'none'})`);
  } catch (err) {
    console.error('Webhook setup failed:', err instanceof Error ? err.message : err);
  }
}
