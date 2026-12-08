import { generateWhatsAppDietGuidance } from './ai.ts';
import { findMealLogForPhoto, submitMealPhoto } from './mealPhoto.ts';
import { handleMealAnswer, parseMealAnswer } from './mealReplies.ts';
import { handleDoctorMessage } from './planReview.ts';
import { getStore, saveStore } from './store.ts';
import {
  dispatchWhatsAppMessage,
  downloadWhatsAppMedia,
  hasProcessedExternalMessage,
} from './whatsapp.ts';

interface InboundImage {
  mediaId: string;
  caption?: string;
}

function digitsOnly(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

function phonesMatch(storedPhone: string, incomingPhone: string): boolean {
  const stored = digitsOnly(storedPhone);
  const incoming = digitsOnly(incomingPhone);
  if (!stored || !incoming) return false;
  return stored.endsWith(incoming.slice(-10)) || incoming.endsWith(stored.slice(-10));
}

function readImage(incoming: Record<string, unknown>): InboundImage | null {
  if (incoming.type === 'image' && incoming.image && typeof incoming.image === 'object') {
    const image = incoming.image as { id?: unknown; caption?: unknown };
    if (typeof image.id === 'string' && image.id.trim()) {
      return {
        mediaId: image.id.trim(),
        caption: typeof image.caption === 'string' ? image.caption.trim() : undefined,
      };
    }
  }

  if (incoming.type === 'document' && incoming.document && typeof incoming.document === 'object') {
    const document = incoming.document as { id?: unknown; caption?: unknown; mime_type?: unknown; filename?: unknown };
    const mime = typeof document.mime_type === 'string' ? document.mime_type.toLowerCase() : '';
    if (typeof document.id === 'string' && document.id.trim() && mime.startsWith('image/')) {
      const caption =
        (typeof document.caption === 'string' && document.caption.trim()) ||
        (typeof document.filename === 'string' && document.filename.trim()) ||
        undefined;
      return { mediaId: document.id.trim(), caption };
    }
  }

  return null;
}

async function confirmPhotoProblem(
  patientId: string,
  externalMessageId: string | undefined,
  caption: string | undefined,
  imageUrl: string | undefined,
  replyText: string
): Promise<void> {
  const patient = getStore().patients.find((item) => item.id === patientId);
  if (!patient) return;
  await dispatchWhatsAppMessage({
    patient,
    sender: 'patient',
    category: 'photo_submission',
    text: caption || 'Meal photo received',
    imageUrl,
    externalMessageId,
  });
  await dispatchWhatsAppMessage({
    patient,
    sender: 'ai',
    category: 'chat',
    text: replyText,
  });
}

function readButtonReply(incoming: Record<string, unknown>): { id: string; title: string } | null {
  if (incoming.type === 'interactive' && incoming.interactive && typeof incoming.interactive === 'object') {
    const interactive = incoming.interactive as { type?: unknown; button_reply?: { id?: unknown; title?: unknown } };
    const reply = interactive.button_reply;
    if (reply && typeof reply === 'object') {
      return {
        id: typeof reply.id === 'string' ? reply.id : '',
        title: typeof reply.title === 'string' ? reply.title : '',
      };
    }
  }
  if (incoming.type === 'button' && incoming.button && typeof incoming.button === 'object') {
    const button = incoming.button as { payload?: unknown; text?: unknown };
    return {
      id: typeof button.payload === 'string' ? button.payload : '',
      title: typeof button.text === 'string' ? button.text : '',
    };
  }
  return null;
}

async function handleOneMessage(incoming: Record<string, unknown>): Promise<void> {
  const externalMessageId = typeof incoming.id === 'string' ? incoming.id.trim() : '';
  if (externalMessageId && hasProcessedExternalMessage(externalMessageId)) {
    return;
  }

  const fromPhone = digitsOnly(typeof incoming.from === 'string' ? incoming.from : '');
  const store = getStore();
  const patient = store.patients.find((item) => phonesMatch(item.whatsappNumber, fromPhone));
  const btn = readButtonReply(incoming);
  console.log(
    `Inbound WhatsApp ${String(incoming.type)} from ...${fromPhone.slice(-4)}` +
      (patient ? ` (patient ${patient.patientCode})` : '') +
      (btn ? ` button=${btn.id || btn.title}` : '')
  );
  // Approve/Edit buttons belong to the dietician even when the same phone is also a patient (common in testing).
  if (btn && /^plan_(approve|edit):/.test(btn.id)) {
    const doctor = store.doctors.find((item) => item.phone && phonesMatch(item.phone, fromPhone));
    if (doctor) {
      doctor.whatsappLastInboundAt = new Date().toISOString();
      saveStore();
      await handleDoctorMessage(doctor, btn.id);
      return;
    }
  }

  if (!patient) {
    const doctors = store.doctors.filter((item) => item.phone && phonesMatch(item.phone, fromPhone));
    if (doctors.length > 0) {
      // Doctor messaged the Nutriz number: this opens Meta's 24-hour window for doctor messages.
      const at = new Date().toISOString();
      for (const doctor of doctors) doctor.whatsappLastInboundAt = at;
      saveStore();
      console.log(
        `WhatsApp message from dietician ${doctors.map((d) => d.doctorCode).join(', ')} recorded (24-hour window open).`
      );
      const button = readButtonReply(incoming);
      await handleDoctorMessage(doctors[0], button ? button.id : null);
      return;
    }
    console.warn(
      `WhatsApp message from an unmatched number ending ${fromPhone.slice(-4) || '????'} was ignored.`
    );
    return;
  }

  const image = readImage(incoming);
  if (image) {
    try {
      const media = await downloadWhatsAppMedia(image.mediaId);
      const mealLog = findMealLogForPhoto(patient);
      if (!mealLog) {
        const reason =
          !patient.dietPlan || patient.dietPlan.status !== 'approved'
            ? 'Your diet plan is not approved yet, so this photo is saved in the chat but no meal was marked Completed.'
            : 'All scheduled meals for today are already Completed or skipped. This photo is saved in the chat.';
        await confirmPhotoProblem(patient.id, externalMessageId, image.caption, media.dataUrl, reason);
        return;
      }

      await submitMealPhoto({
        patient,
        mealLog,
        base64Data: media.base64,
        mimeType: media.mimeType,
        imageDataUrl: media.dataUrl,
        caption: image.caption,
        externalMessageId: externalMessageId || undefined,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'The meal photo could not be saved.';
      console.error('Inbound WhatsApp photo failed:', reason);
      const replyText =
        `We could not save your photo. ${reason}\n\nPlease send the meal photo again as a normal WhatsApp image (JPG or PNG).`;
      if (externalMessageId && hasProcessedExternalMessage(externalMessageId)) {
        await dispatchWhatsAppMessage({
          patient,
          sender: 'ai',
          category: 'photo_required',
          text: replyText,
        });
      } else {
        await confirmPhotoProblem(patient.id, externalMessageId || undefined, image.caption, undefined, replyText);
      }
    }
    return;
  }

  // Reply buttons: interactive.button_reply (inside the 24-hour window) or template quick reply (type "button").
  const buttonReply = readButtonReply(incoming);
  if (buttonReply) {
    const parsed = parseMealAnswer(buttonReply.id) ?? parseMealAnswer(buttonReply.title);
    if (parsed) {
      const outcome = await handleMealAnswer({
        patient,
        answer: parsed.answer,
        mealLogId: parsed.mealLogId,
        displayText: buttonReply.title || (parsed.answer === 'yes' ? 'Yes, completed' : 'No, not yet'),
        externalMessageId: externalMessageId || undefined,
      });
      if (outcome.handled) return;
    }
    // Not a meal answer, or no meal matched: treat it like a typed message.
    incoming = { ...incoming, type: 'text', text: { body: buttonReply.title || buttonReply.id } };
  }

  if (incoming.type === 'text' && incoming.text && typeof incoming.text === 'object') {
    const body = (incoming.text as { body?: unknown }).body;
    if (typeof body !== 'string' || !body.trim()) return;
    const text = body.trim();
    const typedAnswer = parseMealAnswer(text);
    if (typedAnswer) {
      const outcome = await handleMealAnswer({
        patient,
        answer: typedAnswer.answer,
        displayText: text,
        externalMessageId: externalMessageId || undefined,
      });
      if (outcome.handled) return;
    }
    await dispatchWhatsAppMessage({
      patient,
      sender: 'patient',
      category: 'chat',
      text,
      externalMessageId: externalMessageId || undefined,
    });
    const recent = getStore()
      .whatsappMessages.filter((message) => message.patientId === patient.id)
      .slice(-8);
    let replyText: string;
    try {
      replyText = (await generateWhatsAppDietGuidance(patient, 'chat', text, recent)).replyText;
    } catch (err) {
      // Never leave the patient without an answer when the AI is busy.
      console.error(`AI chat reply for ${patient.patientCode} failed:`, err instanceof Error ? err.message : err);
      replyText =
        `Thank you, ${patient.fullName.split(' ')[0]}. We have received your message. ` +
        'Our nutrition assistant is busy right now and will reply shortly. ' +
        'You can keep sending your meal photos here as usual.';
    }
    await dispatchWhatsAppMessage({
      patient,
      sender: 'ai',
      category: 'chat',
      text: replyText,
    });
    return;
  }

  if (typeof incoming.type === 'string' && incoming.type !== 'text') {
    console.warn(`WhatsApp ${incoming.type} message was not handled for patient ${patient.patientCode}.`);
  }
}

export async function handleInboundWhatsAppPayload(body: unknown): Promise<void> {
  const root = body && typeof body === 'object' ? (body as { entry?: unknown }) : {};
  const entries = Array.isArray(root.entry) ? root.entry : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const changes = Array.isArray((entry as { changes?: unknown }).changes)
      ? (entry as { changes: unknown[] }).changes
      : [];
    for (const change of changes) {
      if (!change || typeof change !== 'object') continue;
      const value = (change as { value?: { messages?: unknown; statuses?: unknown } }).value;
      const statuses = Array.isArray(value?.statuses) ? value.statuses : [];
      for (const status of statuses) {
        const st = status as { id?: string; status?: string; recipient_id?: string; errors?: { code?: number; title?: string; message?: string }[] };
        if (st?.status === 'failed') {
          const err = st.errors?.[0];
          console.error(
            `WhatsApp delivery failed to number ending ${String(st.recipient_id ?? '').slice(-4)} (${st.id}): ` +
              `${err?.code ?? ''} ${err?.title ?? err?.message ?? 'unknown error'}`
          );
        } else if (st?.status) {
          console.log(`WhatsApp status ${st.status} for ${st.id} (number ending ${String(st.recipient_id ?? '').slice(-4)})`);
        }
      }
      const messages = Array.isArray(value?.messages) ? value.messages : [];
      for (const incoming of messages) {
        if (!incoming || typeof incoming !== 'object') continue;
        await handleOneMessage(incoming as Record<string, unknown>);
      }
    }
  }
}
