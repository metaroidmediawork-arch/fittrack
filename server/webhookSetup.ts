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

const FITTRACK_WABA_ID = '1035522389402307';
const BLOCKED_WABA_IDS = new Set(['1099378575953941', '109937857953941']);

/** The WhatsApp Business Account must be subscribed to the app, or Meta sends no message webhooks. */
export async function ensureWabaSubscribed(): Promise<void> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const wabaId = process.env.WHATSAPP_WABA_ID?.trim() || FITTRACK_WABA_ID;
  if (!token) return;
  if (BLOCKED_WABA_IDS.has(wabaId)) {
    console.error(`Refusing to subscribe WABA ${wabaId}: it is not the FitTrack account.`);
    return;
  }
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${wabaId}/subscribed_apps`;
  const headers = { Authorization: `Bearer ${token}` };
  try {
    const current = await fetch(url, { headers });
    const listed = (await current.json()) as {
      data?: Array<{ whatsapp_business_api_data?: { id?: string; name?: string } }>;
      error?: { message?: string };
    };
    if (!current.ok) {
      console.error(`WABA subscription lookup failed: ${listed.error?.message ?? current.status}`);
      return;
    }
    const apps = (listed.data ?? []).map((a) => a.whatsapp_business_api_data?.name ?? a.whatsapp_business_api_data?.id);
    console.log(`WABA ${wabaId} subscribed apps: ${apps.join(', ') || 'none'}`);
    const subscribe = await fetch(url, { method: 'POST', headers });
    const result = (await subscribe.json()) as { success?: boolean; error?: { message?: string } };
    console.log(
      subscribe.ok && result.success
        ? `WABA ${wabaId} subscribed to this app (message webhooks on).`
        : `WABA subscribe failed: ${result.error?.message ?? subscribe.status}`
    );
  } catch (err) {
    console.error('WABA subscribe failed:', err instanceof Error ? err.message : err);
  }
}

/** Read-only: logs where Meta sends this phone number's and WABA's webhooks (overrides win over the app URL). */
export async function logWebhookRouting(): Promise<void> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const wabaId = process.env.WHATSAPP_WABA_ID?.trim() || FITTRACK_WABA_ID;
  if (!token || !phoneId) return;
  const headers = { Authorization: `Bearer ${token}` };
  try {
    const phone = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${phoneId}?fields=display_phone_number,webhook_configuration`,
      { headers }
    );
    console.log(`Phone ${phoneId} webhook routing: ${JSON.stringify(await phone.json()).slice(0, 400)}`);
    const apps = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${wabaId}/subscribed_apps`, { headers });
    const data = (await apps.json()) as { data?: Array<Record<string, unknown>> };
    for (const app of data.data ?? []) {
      const info = app.whatsapp_business_api_data as { name?: string } | undefined;
      console.log(`WABA app ${info?.name ?? '?'} override: ${String(app.override_callback_uri ?? 'none')}`);
    }
  } catch (err) {
    console.error('Webhook routing check failed:', err instanceof Error ? err.message : err);
  }
}

const FITTRACK_PHONE_NUMBER_ID = '1255839774279847';

/** A phone-number webhook override beats the app URL. Point the FitTrack number's override at this server. */
export async function ensurePhoneWebhookOverride(): Promise<void> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  if (!token || !phoneId || !verifyToken) return;
  if (phoneId !== FITTRACK_PHONE_NUMBER_ID) {
    console.error(`Refusing to change webhook override on phone ${phoneId}: not the FitTrack number.`);
    return;
  }
  const callbackUrl = `${(process.env.PUBLIC_APP_URL?.trim() || DEFAULT_PUBLIC_URL).replace(/\/$/, '')}${WEBHOOK_PATH}`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const base = `https://graph.facebook.com/${GRAPH_VERSION}/${phoneId}`;
  try {
    const current = await fetch(`${base}?fields=webhook_configuration`, { headers });
    const info = (await current.json()) as { webhook_configuration?: { phone_number?: string } };
    const existing = info.webhook_configuration?.phone_number;
    if (!existing || existing === callbackUrl) {
      console.log(`Phone webhook override: ${existing ?? 'none'} (ok)`);
      return;
    }
    const updated = await fetch(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        webhook_configuration: { override_callback_uri: callbackUrl, verify_token: verifyToken },
      }),
    });
    const result = (await updated.json()) as { success?: boolean; error?: { message?: string } };
    console.log(
      updated.ok && result.success
        ? `Phone webhook override moved from ${existing} to ${callbackUrl}`
        : `Phone webhook override update failed: ${result.error?.message ?? updated.status}`
    );
  } catch (err) {
    console.error('Phone webhook override failed:', err instanceof Error ? err.message : err);
  }
}
