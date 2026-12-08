import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import type {
  DietPlan,
  DoctorAccount,
  MonthlyPatientReport,
  PatientRecord,
  PackageType,
} from './src/types.ts';
import {
  generateMonthlyDietPlan,
  generateWhatsAppDietGuidance,
} from './server/ai.ts';
import { approveDietPlan, sendPlanForReview } from './server/planReview.ts';
import { ensureWelcomeTemplate } from './server/templateSetup.ts';
import {
  ensurePhoneWebhookOverride,
  ensureWabaSubscribed,
  ensureWebhookSubscription,
  logWebhookRouting,
} from './server/webhookSetup.ts';
import { validateBody } from './server/nutritionMath.ts';
import {
  adminLoginLimiter,
  clientKey,
  doctorLoginLimiter,
  patientLoginLimiter,
} from './server/rateLimit.ts';
import { handleInboundWhatsAppPayload } from './server/inboundWhatsApp.ts';
import { handleMealAnswer, parseMealAnswer } from './server/mealReplies.ts';
import {
  buildPatientWelcomeText,
  buildPlanApprovedText,
  buildWaterReminderText,
} from './server/messageFormat.ts';
import { findMealLogForPhoto, submitMealPhoto } from './server/mealPhoto.ts';
import {
  type AuthenticatedRequest,
  extractBearerToken,
  hashSecret,
  requireAdmin,
  requireDoctor,
  requirePatientAccess,
  signSessionToken,
  verifyPlaintextSecretConstantTime,
  verifySecret,
  verifySessionToken,
} from './server/auth.ts';
import {
  diffCalendarDays,
  ensureTodayMealLogs,
  flushStore,
  getAppTimeZone,
  getStore,
  getTodayDateStr,
  initStore,
  sanitizeDoctor,
  saveStore,
} from './server/store.ts';
import {
  dispatchWhatsAppMessage,
  getTemplateLanguage,
  runReminderSchedulerTick,
  sendDoctorWelcomeWhatsApp,
  sendMealReminder,
  templateNameFor,
  validateExternalWebhookUrl,
  verifyWebhookSignature,
} from './server/whatsapp.ts';

const PORT = Number(process.env.PORT) || 3000;

function normalizePhoneDigits(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

function getEnvAdminPasscode(): string | null {
  const val = process.env.ADMIN_PASSCODE?.trim();
  return val && val.length > 0 ? val : null;
}

const ASSET_LINKS = [
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.onrender.fittrack_u94t.twa',
      sha256_cert_fingerprints: [
        'D7:E9:43:A9:B7:AF:A3:C1:BC:E6:D0:97:F7:36:1C:BA:96:2A:EB:D3:7F:13:23:63:9A:B6:CA:E3:10:78:58:58',
      ],
    },
  },
];

const PLAN_RETRY_DELAY_MS = 3 * 60 * 1000;
const PLAN_RETRY_MAX_ATTEMPTS = 6;

/** Retries a failed AI plan in the background, then sends it to the dietician for approval. */
function schedulePlanRetry(patientId: string, doctorId: string, attempt: number): void {
  setTimeout(async () => {
    const store = getStore();
    const patient = store.patients.find((p) => p.id === patientId);
    const doctor = store.doctors.find((d) => d.id === doctorId);
    if (!patient || !doctor || patient.dietPlan) return;
    try {
      patient.dietPlan = await generateMonthlyDietPlan(patient, doctor.doctorName, doctor.clinicName);
      saveStore();
      console.log(`AI plan for ${patient.patientCode} created on retry ${attempt}.`);
      await sendPlanForReview(patient, doctor);
    } catch (err) {
      console.error(`AI plan retry ${attempt} for ${patient.patientCode} failed:`, err instanceof Error ? err.message : err);
      if (attempt < PLAN_RETRY_MAX_ATTEMPTS) schedulePlanRetry(patientId, doctorId, attempt + 1);
    }
  }, PLAN_RETRY_DELAY_MS);
}

async function startServer(): Promise<void> {
  await initStore();
  void ensureWelcomeTemplate();
  const app = express();
  // Tunnel/proxy ke peeche asli client IP padhne ke liye (rate-limit sahi kaam kare).
  app.set('trust proxy', true);
  // Raw body stash karo taaki webhook ka HMAC signature verify ho sake (C2).
  app.use(
    express.json({
      limit: '12mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // ---------------------------------------------------------------------------
  // Health & Auth Endpoints
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'fittrack-by-grok',
      timezone: getAppTimeZone(),
      today: getTodayDateStr(),
    });
  });

  app.get('/api/auth/admin/status', (_req, res) => {
    const store = getStore();
    const envPasscode = getEnvAdminPasscode();
    if (envPasscode) {
      res.json({ mode: 'env_configured' });
      return;
    }
    if (store.adminCredentialHash && store.adminCredentialSalt) {
      res.json({ mode: 'claimed' });
      return;
    }
    res.json({ mode: 'claim_required' });
  });

  app.post('/api/auth/admin/claim', (req, res) => {
    const store = getStore();
    if (getEnvAdminPasscode() || (store.adminCredentialHash && store.adminCredentialSalt)) {
      res.status(409).json({ error: 'Admin password is already configured.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 6) {
      res.status(400).json({ error: 'Choose an admin passcode of at least 6 characters.' });
      return;
    }
    const { hash, salt } = hashSecret(passcode);
    store.adminCredentialHash = hash;
    store.adminCredentialSalt = salt;
    saveStore();

    const token = signSessionToken({ role: 'admin' });
    res.json({ token, role: 'admin' });
  });

  app.post('/api/auth/admin/login', (req, res) => {
    const store = getStore();
    const rlKey = clientKey(req.ip, 'admin');
    const rl = adminLoginLimiter.check(rlKey);
    if (rl.blocked) {
      res.status(429).json({ error: `Bahut saare galat attempts. ${rl.retryAfterSec}s baad try karo.` });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: 'Passcode is required.' });
      return;
    }

    const envPasscode = getEnvAdminPasscode();
    let valid = false;
    if (envPasscode) {
      valid = verifyPlaintextSecretConstantTime(passcode, envPasscode);
    } else if (store.adminCredentialHash && store.adminCredentialSalt) {
      valid = verifySecret(passcode, store.adminCredentialHash, store.adminCredentialSalt);
    } else {
      res.status(400).json({ error: 'Admin password not set yet. Complete first-run setup.' });
      return;
    }

    if (!valid) {
      adminLoginLimiter.fail(rlKey);
      res.status(401).json({ error: 'Invalid Grok Admin passcode.' });
      return;
    }

    adminLoginLimiter.success(rlKey);
    const token = signSessionToken({ role: 'admin' });
    res.json({ token, role: 'admin' });
  });

  app.post('/api/auth/doctor/login', (req, res) => {
    const store = getStore();
    const doctorCode =
      typeof req.body?.doctorCode === 'string' ? req.body.doctorCode.trim().toUpperCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const rlKey = clientKey(req.ip, doctorCode);
    const rl = doctorLoginLimiter.check(rlKey);
    if (rl.blocked) {
      res.status(429).json({ error: `Bahut saare galat attempts. ${rl.retryAfterSec}s baad try karo.` });
      return;
    }

    if (!doctorCode || !password) {
      res.status(400).json({ error: 'Doctor ID and password are required.' });
      return;
    }

    const doctor = store.doctors.find((d) => d.doctorCode.toUpperCase() === doctorCode);
    if (!doctor || !verifySecret(password, doctor.passwordHash, doctor.passwordSalt)) {
      doctorLoginLimiter.fail(rlKey);
      res.status(401).json({ error: 'Invalid Doctor ID or password.' });
      return;
    }
    doctorLoginLimiter.success(rlKey);

    if (doctor.status !== 'active') {
      res.status(403).json({ error: 'Your clinic license is currently suspended by Grok Admin.' });
      return;
    }

    const token = signSessionToken({
      role: 'doctor',
      doctorId: doctor.id,
      doctorCode: doctor.doctorCode,
    });
    res.json({ token, role: 'doctor', doctor: sanitizeDoctor(doctor) });
  });

  app.post('/api/auth/patient/login', (req, res) => {
    const store = getStore();
    const patientCode =
      typeof req.body?.patientCode === 'string' ? req.body.patientCode.trim().toUpperCase() : '';
    const phoneLast4 =
      typeof req.body?.phoneLast4 === 'string' ? req.body.phoneLast4.replace(/[^\d]/g, '') : '';

    const rlKey = clientKey(req.ip, patientCode);
    const rl = patientLoginLimiter.check(rlKey);
    if (rl.blocked) {
      res.status(429).json({ error: `Bahut saare galat attempts. ${rl.retryAfterSec}s baad try karo.` });
      return;
    }

    if (!patientCode || phoneLast4.length !== 4) {
      res.status(400).json({ error: 'Enter your Patient Code and last 4 digits of WhatsApp number.' });
      return;
    }

    const patient = store.patients.find((p) => p.patientCode.toUpperCase() === patientCode);
    if (!patient) {
      patientLoginLimiter.fail(rlKey);
      res.status(401).json({ error: 'Patient code or phone digits did not match.' });
      return;
    }
    const digits = normalizePhoneDigits(patient.whatsappNumber);
    if (!digits.endsWith(phoneLast4)) {
      patientLoginLimiter.fail(rlKey);
      res.status(401).json({ error: 'Patient code or phone digits did not match.' });
      return;
    }
    patientLoginLimiter.success(rlKey);

    const token = signSessionToken({
      role: 'patient',
      patientId: patient.id,
      doctorId: patient.doctorId,
    });
    res.json({
      token,
      role: 'patient',
      patientId: patient.id,
      patientName: patient.fullName,
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.json({ authenticated: false });
      return;
    }
    const payload = verifySessionToken(token);
    if (!payload) {
      res.json({ authenticated: false });
      return;
    }
    const store = getStore();
    if (payload.role === 'doctor' && payload.doctorId) {
      const doc = store.doctors.find((d) => d.id === payload.doctorId);
      if (!doc || doc.status !== 'active') {
        res.json({ authenticated: false });
        return;
      }
      res.json({ authenticated: true, role: 'doctor', doctor: sanitizeDoctor(doc) });
      return;
    }
    if (payload.role === 'patient' && payload.patientId) {
      const patient = store.patients.find((p) => p.id === payload.patientId);
      if (!patient) {
        res.json({ authenticated: false });
        return;
      }
      res.json({
        authenticated: true,
        role: 'patient',
        patientId: patient.id,
        patientName: patient.fullName,
      });
      return;
    }
    res.json({ authenticated: true, role: payload.role });
  });

  // ---------------------------------------------------------------------------
  // Grok Admin Routes
  // ---------------------------------------------------------------------------
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const store = getStore();
    const doctors = store.doctors.map((doc) => {
      const docPatients = store.patients.filter((p) => p.doctorId === doc.id);
      return {
        ...sanitizeDoctor(doc),
        patientCount: docPatients.length,
        activePlansCount: docPatients.filter((p) => p.dietPlan?.status === 'approved').length,
      };
    });

    const totalMRR = store.doctors
      .filter((d) => d.status === 'active')
      .reduce((acc, d) => acc + d.monthlyFeeInr, 0);

    res.json({
      doctors,
      stats: {
        totalClinics: store.doctors.length,
        activeClinics: store.doctors.filter((d) => d.status === 'active').length,
        totalPatients: store.patients.length,
        softwareMrrInr: totalMRR,
      },
    });
  });

  app.post('/api/admin/doctors', requireAdmin, async (req, res) => {
    const store = getStore();
    const {
      clinicName,
      doctorName,
      specialty,
      city,
      phone,
      licenseTier,
      monthlyFeeInr,
      doctorCode,
      password,
    } = req.body ?? {};

    const cleanCode = typeof doctorCode === 'string' ? doctorCode.trim().toUpperCase() : '';
    const cleanPass = typeof password === 'string' ? password.trim() : '';

    if (
      !clinicName ||
      !doctorName ||
      !cleanCode ||
      cleanPass.length < 8
    ) {
      res.status(400).json({
        error: 'Clinic name, Doctor name, Doctor ID, and Password (min 8 chars) are required.',
      });
      return;
    }

    if (store.doctors.some((d) => d.doctorCode.toUpperCase() === cleanCode)) {
      res.status(409).json({ error: `Doctor ID "${cleanCode}" already exists.` });
      return;
    }

    const { hash, salt } = hashSecret(cleanPass);
    const newDoctor: DoctorAccount & { passwordHash: string; passwordSalt: string } = {
      id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      doctorCode: cleanCode,
      clinicName: String(clinicName).trim(),
      doctorName: String(doctorName).trim(),
      specialty: String(specialty || 'Clinical Nutrition & Dietetics').trim(),
      city: String(city || 'Mumbai').trim(),
      phone: String(phone || '').trim(),
      licenseTier:
        licenseTier === 'Enterprise' || licenseTier === 'Multi-Practitioner'
          ? licenseTier
          : 'Clinic Starter',
      monthlyFeeInr: Number(monthlyFeeInr) > 0 ? Number(monthlyFeeInr) : 4999,
      status: 'active',
      createdAt: new Date().toISOString(),
      passwordHash: hash,
      passwordSalt: salt,
    };

    store.doctors.push(newDoctor);
    saveStore();
    const whatsappWelcome = await sendDoctorWelcomeWhatsApp(newDoctor);
    res.status(201).json({ doctor: sanitizeDoctor(newDoctor), whatsappWelcome });
  });

  app.patch('/api/admin/doctors/:doctorId', requireAdmin, async (req, res) => {
    const store = getStore();
    const doc = store.doctors.find((d) => d.id === req.params.doctorId);
    if (!doc) {
      res.status(404).json({ error: 'Clinic/Doctor account not found.' });
      return;
    }

    if (req.body?.status === 'active' || req.body?.status === 'suspended') {
      doc.status = req.body.status;
    }
    if (typeof req.body?.newPassword === 'string' && req.body.newPassword.trim().length >= 4) {
      const { hash, salt } = hashSecret(req.body.newPassword.trim());
      doc.passwordHash = hash;
      doc.passwordSalt = salt;
    }
    let phoneChanged = false;
    if (typeof req.body?.phone === 'string' && req.body.phone.trim() !== doc.phone) {
      doc.phone = req.body.phone.trim();
      doc.whatsappWelcomeSentAt = undefined;
      phoneChanged = true;
    }
    saveStore();
    const whatsappWelcome = phoneChanged && doc.phone ? await sendDoctorWelcomeWhatsApp(doc) : undefined;
    res.json({ doctor: sanitizeDoctor(doc), whatsappWelcome });
  });

  // Re-send the WhatsApp welcome to the doctor's phone (Grok Admin button).
  app.post('/api/admin/doctors/:doctorId/whatsapp-welcome', requireAdmin, async (req, res) => {
    const doc = getStore().doctors.find((d) => d.id === req.params.doctorId);
    if (!doc) {
      res.status(404).json({ error: 'Clinic/Doctor account not found.' });
      return;
    }
    const whatsappWelcome = await sendDoctorWelcomeWhatsApp(doc);
    res.status(whatsappWelcome.channel === 'meta_error' ? 502 : 200).json({
      doctor: sanitizeDoctor(doc),
      whatsappWelcome,
      error: whatsappWelcome.channel === 'meta_error' ? whatsappWelcome.error : undefined,
    });
  });

  // Test WhatsApp to every patient, using the approved welcome template (works outside the 24-hour window).
  app.post('/api/admin/patients/whatsapp-test', requireAdmin, async (_req, res) => {
    const store = getStore();
    let sent = 0;
    const failed: Array<{ patientCode: string; error: string }> = [];
    for (const patient of store.patients) {
      const doctor = store.doctors.find((d) => d.id === patient.doctorId);
      if (!doctor) continue;
      const message = await dispatchWhatsAppMessage({
        patient,
        sender: 'system',
        category: 'onboarding',
        text: buildPatientWelcomeText({ patient, doctor }),
        template: {
          kind: 'welcome',
          bodyParameters: [
            patient.fullName,
            doctor.clinicName,
            doctor.doctorName,
            `${patient.packageName} (Rs ${patient.packagePriceInr}/month)`,
            patient.patientCode,
          ],
        },
      });
      if (message.deliveryChannel === 'meta_error') {
        failed.push({ patientCode: patient.patientCode, error: message.deliveryError ?? 'failed' });
      } else {
        sent++;
      }
    }
    res.json({ total: store.patients.length, sent, failed });
  });

  app.get('/api/admin/bot-config', requireAdmin, (_req, res) => {
    const store = getStore();
    const recentDeliveryIssues = store.whatsappMessages
      .filter((message) => message.deliveryChannel === 'meta_error' && message.deliveryError)
      .slice(-15)
      .reverse()
      .map((message) => {
        const patient = store.patients.find((item) => item.id === message.patientId);
        return {
          id: message.id,
          patientName: patient?.fullName ?? 'Unknown patient',
          patientCode: patient?.patientCode ?? '',
          whatsappNumber: patient?.whatsappNumber ?? '',
          category: message.category,
          timestamp: message.timestamp,
          deliveryError: message.deliveryError,
          textPreview: message.text.replace(/\s+/g, ' ').slice(0, 160),
        };
      });

    res.json({
      hasBotKey: Boolean(process.env.GROK_BOT_SECRET?.trim() || store.grokBotKeyHash),
      grokBotWebhookUrl: store.grokBotWebhookUrl ?? '',
      metaConfigured: Boolean(
        process.env.WHATSAPP_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
      ),
      appTimeZone: getAppTimeZone(),
      templateLanguage: getTemplateLanguage(),
      templates: {
        welcome: templateNameFor('welcome'),
        mealReminder: templateNameFor('meal_reminder'),
        nudge: templateNameFor('nudge'),
        water: templateNameFor('water'),
      },
      recentDeliveryIssues,
    });
  });

  app.post('/api/admin/bot-config', requireAdmin, (req, res) => {
    const store = getStore();
    const rawUrl =
      typeof req.body?.grokBotWebhookUrl === 'string'
        ? req.body.grokBotWebhookUrl.trim()
        : '';

    if (rawUrl) {
      try {
        const validated = validateExternalWebhookUrl(rawUrl);
        store.grokBotWebhookUrl = validated.toString();
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid outbound webhook URL.',
        });
        return;
      }
    } else {
      store.grokBotWebhookUrl = null;
    }
    saveStore();
    res.json({ grokBotWebhookUrl: store.grokBotWebhookUrl ?? '' });
  });

  app.post('/api/admin/bot-config/rotate-key', requireAdmin, (_req, res) => {
    const store = getStore();
    const botKey = `ftb_${crypto.randomBytes(20).toString('hex')}`;
    const { hash, salt } = hashSecret(botKey);
    store.grokBotKeyHash = hash;
    store.grokBotKeySalt = salt;
    saveStore();
    res.json({ botKey });
  });

  // ---------------------------------------------------------------------------
  // Doctor Portal Routes
  // ---------------------------------------------------------------------------
  app.get('/api/doctor/patients', requireDoctor, (req: AuthenticatedRequest, res) => {
    const store = getStore();
    const doctorId = req.auth!.doctorId!;
    let mutated = false;
    const patients = store.patients
      .filter((p) => p.doctorId === doctorId)
      .map((p) => {
        if (ensureTodayMealLogs(p)) mutated = true;
        return p;
      });
    if (mutated) saveStore();

    res.json({ patients });
  });

  app.post('/api/doctor/patients', requireDoctor, async (req: AuthenticatedRequest, res) => {
    const store = getStore();
    const doctorId = req.auth!.doctorId!;
    const doctor = store.doctors.find((d) => d.id === doctorId);
    if (!doctor) {
      res.status(404).json({ error: 'Doctor profile not found.' });
      return;
    }

    const {
      fullName,
      whatsappNumber,
      age,
      gender,
      heightCm,
      currentWeightKg,
      targetWeightKg,
      packageName,
      packagePriceInr,
      dietaryPreference,
      medicalConditions,
      requirements,
    } = req.body ?? {};

    if (!fullName || !whatsappNumber) {
      res.status(400).json({ error: 'Patient full name and WhatsApp number are required.' });
      return;
    }

    // H1: pehle galat input (age -5, height 900) chup-chaap default ho jata tha.
    // Ab out-of-range input clear error deta hai, kyunki poora plan inhi numbers pe banta hai.
    const bodyCheck = validateBody({ age, heightCm, currentWeightKg, targetWeightKg });
    if (!bodyCheck.ok) {
      res.status(400).json({ error: bodyCheck.errors.join(' ') });
      return;
    }

    // H3: ek WhatsApp number = ek patient. Pehle do patient same number pe ho
    // sakte the, jisse inbound replies/photos galat record me chale jaate the.
    const incomingDigits = normalizePhoneDigits(String(whatsappNumber));
    const last10 = incomingDigits.slice(-10);
    const phoneClash = store.patients.find(
      (p) => normalizePhoneDigits(p.whatsappNumber).slice(-10) === last10 && last10.length === 10
    );
    if (phoneClash) {
      res.status(409).json({
        error: `Yeh WhatsApp number pehle se patient ${phoneClash.patientCode} (${phoneClash.fullName}) ke saath hai. Ek number ek hi patient ko de sakte hain.`,
      });
      return;
    }

    const today = getTodayDateStr();
    // H2: code max-existing se nikaalo, delete ke baad bhi duplicate na bane.
    const maxNum = store.patients.reduce((max, p) => {
      const m = /^PT-(\d+)$/.exec(p.patientCode);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 100);
    const nextNum = maxNum + 1;
    const patient: PatientRecord = {
      id: `pat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      doctorId,
      patientCode: `PT-${nextNum}`,
      fullName: String(fullName).trim(),
      whatsappNumber: String(whatsappNumber).trim(),
      age: Number(age) > 0 ? Number(age) : 30,
      gender: gender === 'Male' || gender === 'Other' ? gender : 'Female',
      heightCm: Number(heightCm) > 0 ? Number(heightCm) : 165,
      currentWeightKg: Number(currentWeightKg) > 0 ? Number(currentWeightKg) : 72,
      targetWeightKg: Number(targetWeightKg) > 0 ? Number(targetWeightKg) : 64,
      weightHistory: [
        {
          id: `wt_${Date.now()}`,
          date: today,
          weightKg: Number(currentWeightKg) > 0 ? Number(currentWeightKg) : 72,
          note: 'Initial baseline',
        },
      ],
      packageName: (packageName as PackageType) || 'Weight Loss 30-Day Intensive',
      packagePriceInr: Number(packagePriceInr) > 0 ? Number(packagePriceInr) : 3500,
      packageStartDate: today,
      dietaryPreference: dietaryPreference || 'Vegetarian',
      medicalConditions: String(medicalConditions || '').trim(),
      requirements: String(requirements || '').trim(),
      waterGlassesToday: 0,
      waterDate: today,
      waterRemindersSentToday: [],
      whatsappConnected: true,
      dietPlan: null,
      mealLogs: [],
      specialEvents: [],
      createdAt: new Date().toISOString(),
    };

    store.patients.push(patient);
    saveStore();

    // Step 1: Immediate WhatsApp "You are connected with Nutriz" message
    const welcomeMessage = await dispatchWhatsAppMessage({
      patient,
      sender: 'system',
      category: 'onboarding',
      text: buildPatientWelcomeText({ patient, doctor }),
      template: {
        kind: 'welcome',
        bodyParameters: [
          patient.fullName,
          doctor.clinicName,
          doctor.doctorName,
          `${patient.packageName} (Rs ${patient.packagePriceInr}/month)`,
          patient.patientCode,
        ],
      },
    });

    // Step 2: Automatically generate AI Monthly Diet Plan for Doctor Approval
    let aiError: string | null = null;
    try {
      const plan = await generateMonthlyDietPlan(patient, doctor.doctorName, doctor.clinicName);
      patient.dietPlan = plan;
      saveStore();
      await sendPlanForReview(patient, doctor);
    } catch (err) {
      console.error(`AI plan for ${patient.patientCode} failed:`, err instanceof Error ? err.message : err);
      aiError =
        'AI abhi busy hai. Diet plan agle kuch minute mein apne aap ban jayega aur dietician ko WhatsApp pe chala jayega.';
      schedulePlanRetry(patient.id, doctor.id, 1);
    }

    res.status(201).json({ patient, welcomeMessage, aiError });
  });

  app.post(
    '/api/doctor/patients/:patientId/regenerate-plan',
    requireDoctor,
    async (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find(
        (p) => p.id === req.params.patientId && p.doctorId === req.auth!.doctorId
      );
      if (!patient) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }
      const doctor = store.doctors.find((d) => d.id === req.auth!.doctorId)!;
      try {
        const plan = await generateMonthlyDietPlan(patient, doctor.doctorName, doctor.clinicName);
        patient.dietPlan = plan;
        saveStore();
        await sendPlanForReview(patient, doctor);
        res.json({ patient });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'AI plan generation failed.';
        res.status(500).json({ error: message });
      }
    }
  );

  // Dietician sends one patient a test WhatsApp (approved welcome template).
  app.post('/api/doctor/patients/:patientId/whatsapp-test', requireDoctor, async (req: AuthenticatedRequest, res) => {
    const store = getStore();
    const patient = store.patients.find(
      (p) => p.id === req.params.patientId && p.doctorId === req.auth!.doctorId
    );
    const doctor = store.doctors.find((d) => d.id === req.auth!.doctorId);
    if (!patient || !doctor) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    const message = await dispatchWhatsAppMessage({
      patient,
      sender: 'system',
      category: 'onboarding',
      text: buildPatientWelcomeText({ patient, doctor }),
      template: {
        kind: 'welcome',
        bodyParameters: [
          patient.fullName,
          doctor.clinicName,
          doctor.doctorName,
          `${patient.packageName} (Rs ${patient.packagePriceInr}/month)`,
          patient.patientCode,
        ],
      },
    });
    if (message.deliveryChannel === 'meta_error') {
      res.status(502).json({ error: message.deliveryError ?? 'WhatsApp send failed.' });
      return;
    }
    res.json({ sent: true, channel: message.deliveryChannel });
  });

  // Dietician edits a patient's name or WhatsApp number.
  app.patch('/api/doctor/patients/:patientId', requireDoctor, (req: AuthenticatedRequest, res) => {
    const store = getStore();
    const patient = store.patients.find(
      (p) => p.id === req.params.patientId && p.doctorId === req.auth!.doctorId
    );
    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
    const whatsappNumber = typeof req.body?.whatsappNumber === 'string' ? req.body.whatsappNumber.trim() : '';
    if (whatsappNumber) {
      const last10 = normalizePhoneDigits(whatsappNumber).slice(-10);
      if (last10.length !== 10) {
        res.status(400).json({ error: 'WhatsApp number me 10 digit hone chahiye.' });
        return;
      }
      const clash = store.patients.find(
        (p) => p.id !== patient.id && normalizePhoneDigits(p.whatsappNumber).slice(-10) === last10
      );
      if (clash) {
        res.status(409).json({
          error: `Yeh WhatsApp number pehle se patient ${clash.patientCode} (${clash.fullName}) ke saath hai.`,
        });
        return;
      }
      patient.whatsappNumber = whatsappNumber;
    }
    if (fullName) patient.fullName = fullName.slice(0, 120);
    saveStore();
    res.json({ patient });
  });

  // Dietician removes one of their own patients (and that patient's chat history).
  app.delete('/api/doctor/patients/:patientId', requireDoctor, (req: AuthenticatedRequest, res) => {
    const store = getStore();
    const index = store.patients.findIndex(
      (p) => p.id === req.params.patientId && p.doctorId === req.auth!.doctorId
    );
    if (index === -1) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    const [removed] = store.patients.splice(index, 1);
    store.whatsappMessages = store.whatsappMessages.filter((m) => m.patientId !== removed.id);
    saveStore();
    console.log(`Patient ${removed.patientCode} deleted by ${req.auth!.doctorId}.`);
    res.json({ deleted: removed.patientCode });
  });

  app.put('/api/doctor/patients/:patientId/plan', requireDoctor, (req: AuthenticatedRequest, res) => {
    const store = getStore();
    const patient = store.patients.find(
      (p) => p.id === req.params.patientId && p.doctorId === req.auth!.doctorId
    );
    if (!patient || !patient.dietPlan) {
      res.status(404).json({ error: 'Patient diet plan not found.' });
      return;
    }

    const incoming = req.body as Partial<DietPlan>;
    if (Array.isArray(incoming.dailyMeals)) {
      patient.dietPlan.dailyMeals = incoming.dailyMeals;
    }
    if (typeof incoming.dailyCaloriesTarget === 'number') {
      patient.dietPlan.dailyCaloriesTarget = incoming.dailyCaloriesTarget;
    }
    if (typeof incoming.waterTargetLiters === 'number') {
      patient.dietPlan.waterTargetLiters = incoming.waterTargetLiters;
    }
    if (typeof incoming.doctorNotes === 'string') {
      patient.dietPlan.doctorNotes = incoming.doctorNotes;
    }
    saveStore();
    res.json({ patient });
  });

  app.post(
    '/api/doctor/patients/:patientId/approve-plan',
    requireDoctor,
    async (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find(
        (p) => p.id === req.params.patientId && p.doctorId === req.auth!.doctorId
      );
      if (!patient || !patient.dietPlan) {
        res.status(404).json({ error: 'No pending diet plan found for this patient.' });
        return;
      }
      const doctor = store.doctors.find((d) => d.id === req.auth!.doctorId)!;

      const outcome = await approveDietPlan(patient, doctor, {
        acknowledgeConflicts: req.body?.acknowledgeConflicts === true,
        doctorNotes: typeof req.body?.doctorNotes === 'string' ? req.body.doctorNotes : undefined,
      });
      if (!outcome.ok) {
        res.status(409).json({
          error:
            'Diet plan patient ki restrictions se conflict karta hai. Items edit karo, ya jaan-boojh ke approve karne ke liye acknowledgeConflicts: true bhejo.',
          conflicts: outcome.conflicts.map((c) => ({
            restriction: c.restrictionLabel,
            location: c.location,
            item: c.item,
            matched: c.matched,
          })),
        });
        return;
      }

      res.json({ patient });
    }
  );

  app.post(
    '/api/doctor/patients/:patientId/patient-token',
    requireDoctor,
    (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find(
        (p) => p.id === req.params.patientId && p.doctorId === req.auth!.doctorId
      );
      if (!patient) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }
      const token = signSessionToken({
        role: 'patient',
        patientId: patient.id,
        doctorId: patient.doctorId,
      });
      res.json({ token, patientId: patient.id });
    }
  );

  app.get('/api/doctor/reports/monthly', requireDoctor, (req: AuthenticatedRequest, res) => {
    const store = getStore();
    const doctorPatients = store.patients.filter((p) => p.doctorId === req.auth!.doctorId);

    const reports: MonthlyPatientReport[] = doctorPatients.map((p) => {
      const totalTrackedMeals = p.mealLogs.length;
      const photoVerifiedMeals = p.mealLogs.filter(
        (m) => m.status === 'completed_photo_verified'
      ).length;
      const skippedMeals = p.mealLogs.filter((m) => m.status === 'skipped').length;
      const pendingOrOverdueMeals = p.mealLogs.filter(
        (m) => m.status !== 'completed_photo_verified' && m.status !== 'skipped'
      ).length;
      const adherencePercent =
        totalTrackedMeals > 0 ? Math.round((photoVerifiedMeals / totalTrackedMeals) * 100) : 0;
      const totalNudgesSent = p.mealLogs.reduce((acc, m) => acc + m.nudgeCount, 0);
      const waterTargetGlasses = p.dietPlan
        ? Math.max(1, Math.round(p.dietPlan.waterTargetLiters / 0.25))
        : 12;

      return {
        patientId: p.id,
        patientName: p.fullName,
        patientCode: p.patientCode,
        packageName: p.packageName,
        packagePriceInr: p.packagePriceInr,
        planStatus: p.dietPlan ? p.dietPlan.status : 'not_generated',
        cycleStartDate: p.dietPlan?.cycleStartDate || p.packageStartDate,
        cycleEndDate: p.dietPlan?.cycleEndDate || p.packageStartDate,
        totalTrackedMeals,
        photoVerifiedMeals,
        pendingOrOverdueMeals,
        skippedMeals,
        adherencePercent,
        totalNudgesSent,
        waterGlassesToday: p.waterGlassesToday,
        waterTargetGlasses,
        specialEventsCount: p.specialEvents.length,
        cheatDayCount: p.specialEvents.filter((e) => e.type === 'cheat_day').length,
        eatingOutCount: p.specialEvents.filter((e) => e.type === 'eating_out').length,
        skipEventCount: p.specialEvents.filter((e) => e.type === 'skip_meal').length,
      };
    });

    res.json({ reports, patients: doctorPatients });
  });

  // ---------------------------------------------------------------------------
  // Patient Panel Progress & Weight Tracking Routes
  // ---------------------------------------------------------------------------
  app.get(
    '/api/patient/:patientId/progress',
    requirePatientAccess,
    (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find((p) => p.id === req.params.patientId)!;
      let mutated = ensureTodayMealLogs(patient);

      if (!Array.isArray(patient.weightHistory) || patient.weightHistory.length === 0) {
        patient.weightHistory = [
          {
            id: `wt_init_${patient.id}`,
            date: patient.packageStartDate,
            weightKg: patient.currentWeightKg,
            note: 'Initial baseline',
          },
        ];
        mutated = true;
      }
      if (mutated) saveStore();

      const doctor = store.doctors.find((d) => d.id === patient.doctorId);
      const today = getTodayDateStr();
      const todayLogs = patient.mealLogs.filter((m) => m.date === today);

      const cycleStart = patient.dietPlan?.cycleStartDate || patient.packageStartDate;
      const cycleDurationDays = patient.dietPlan?.cycleDurationDays || 30;
      const elapsedDays = Math.max(0, diffCalendarDays(today, cycleStart));
      const cycleDayNumber = Math.min(cycleDurationDays, elapsedDays + 1);
      const daysRemaining = Math.max(0, cycleDurationDays - cycleDayNumber);

      const totalTrackedMeals = patient.mealLogs.length;
      const photoVerifiedMeals = patient.mealLogs.filter(
        (m) => m.status === 'completed_photo_verified'
      ).length;
      const skippedMeals = patient.mealLogs.filter((m) => m.status === 'skipped').length;
      const pendingOrOverdueMeals = patient.mealLogs.filter(
        (m) => m.status !== 'completed_photo_verified' && m.status !== 'skipped'
      ).length;
      const adherencePercent =
        totalTrackedMeals > 0 ? Math.round((photoVerifiedMeals / totalTrackedMeals) * 100) : 0;
      const totalNudgesSent = patient.mealLogs.reduce((acc, m) => acc + m.nudgeCount, 0);
      const waterTargetGlasses = patient.dietPlan
        ? Math.max(1, Math.round(patient.dietPlan.waterTargetLiters / 0.25))
        : 12;

      const startingWeightKg = patient.weightHistory[0]?.weightKg ?? patient.currentWeightKg;
      const weightChangeKg = Number((patient.currentWeightKg - startingWeightKg).toFixed(1));

      res.json({
        patient,
        doctorName: doctor?.doctorName ?? 'Your Doctor',
        clinicName: doctor?.clinicName ?? 'Nutriz Clinic',
        todayLogs,
        weightHistory: patient.weightHistory,
        metrics: {
          cycleDayNumber,
          cycleDurationDays,
          daysRemaining,
          startingWeightKg,
          currentWeightKg: patient.currentWeightKg,
          targetWeightKg: patient.targetWeightKg,
          weightChangeKg,
          totalTrackedMeals,
          photoVerifiedMeals,
          pendingOrOverdueMeals,
          skippedMeals,
          adherencePercent,
          totalNudgesSent,
          waterTargetGlasses,
        },
      });
    }
  );

  app.post(
    '/api/patient/:patientId/weight',
    requirePatientAccess,
    (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find((p) => p.id === req.params.patientId)!;
      const weightKg = Number(req.body?.weightKg);
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 120) : '';

      if (!Number.isFinite(weightKg) || weightKg < 20 || weightKg > 350) {
        res.status(400).json({ error: 'Enter a valid weight between 20 kg and 350 kg.' });
        return;
      }

      const today = getTodayDateStr();
      if (!Array.isArray(patient.weightHistory) || patient.weightHistory.length === 0) {
        patient.weightHistory = [
          {
            id: `wt_init_${patient.id}`,
            date: patient.packageStartDate,
            weightKg: patient.currentWeightKg,
            note: 'Initial baseline',
          },
        ];
      }

      const roundedWeight = Number(weightKg.toFixed(1));
      patient.weightHistory.push({
        id: `wt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        date: today,
        weightKg: roundedWeight,
        note: note || 'Weight check-in',
      });
      patient.currentWeightKg = roundedWeight;
      saveStore();

      res.status(201).json({
        currentWeightKg: patient.currentWeightKg,
        weightHistory: patient.weightHistory,
      });
    }
  );

  // ---------------------------------------------------------------------------
  // WhatsApp Patient Companion & Real-Time Scheduler Routes
  // ---------------------------------------------------------------------------
  app.get(
    '/api/whatsapp/:patientId/thread',
    requirePatientAccess,
    (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find((p) => p.id === req.params.patientId)!;
      if (ensureTodayMealLogs(patient)) saveStore();

      const doctor = store.doctors.find((d) => d.id === patient.doctorId);
      const messages = store.whatsappMessages.filter((m) => m.patientId === patient.id);
      const today = getTodayDateStr();
      const todayLogs = patient.mealLogs.filter((m) => m.date === today);

      res.json({
        patient,
        clinicName: doctor?.clinicName ?? 'Nutriz Clinic',
        doctorName: doctor?.doctorName ?? 'Your Doctor',
        todayLogs,
        messages,
      });
    }
  );

  app.post(
    '/api/whatsapp/:patientId/message',
    requirePatientAccess,
    async (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find((p) => p.id === req.params.patientId)!;
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const intentOverride = req.body?.intent as
        | 'skip_meal'
        | 'cheat_day'
        | 'eating_out'
        | 'water_logged'
        | 'chat'
        | undefined;

      if (!text) {
        res.status(400).json({ error: 'Message text cannot be empty.' });
        return;
      }

      const buttonId = typeof req.body?.buttonId === 'string' ? req.body.buttonId.trim() : '';
      const mealAnswer = parseMealAnswer(buttonId || text);
      if (mealAnswer && !intentOverride) {
        const outcome = await handleMealAnswer({
          patient,
          answer: mealAnswer.answer,
          mealLogId: mealAnswer.mealLogId,
          displayText: text,
        });
        if (outcome.handled) {
          res.json({ outcome, patient });
          return;
        }
      }

      const lower = text.toLowerCase();
      let detectedIntent: 'skip_meal' | 'cheat_day' | 'eating_out' | 'water_logged' | 'chat' =
        intentOverride || 'chat';

      if (detectedIntent === 'chat') {
        if (lower.includes('skip') || lower.includes('miss')) {
          detectedIntent = 'skip_meal';
        } else if (lower.includes('cheat')) {
          detectedIntent = 'cheat_day';
        } else if (
          lower.includes('bahar') ||
          lower.includes('outside') ||
          lower.includes('eating out') ||
          lower.includes('restaurant')
        ) {
          detectedIntent = 'eating_out';
        } else if (lower.includes('drank 1 glass water') || lower === 'water') {
          detectedIntent = 'water_logged';
        }
      }

      const categoryMap = {
        skip_meal: 'skip_meal',
        cheat_day: 'cheat_day',
        eating_out: 'eating_out',
        water_logged: 'water_reminder',
        chat: 'chat',
      } as const;

      const patientMsg = await dispatchWhatsAppMessage({
        patient,
        sender: 'patient',
        category: categoryMap[detectedIntent],
        text,
      });

      // Handle quick water log
      if (detectedIntent === 'water_logged') {
        ensureTodayMealLogs(patient);
        patient.waterGlassesToday += 1;
        const targetLiters = patient.dietPlan?.waterTargetLiters ?? 3;
        const loggedLiters = Number((patient.waterGlassesToday * 0.25).toFixed(2));
        patient.specialEvents.push({
          id: `ev_${Date.now()}`,
          timestamp: new Date().toISOString(),
          type: 'water_logged',
          patientNote: 'Logged 250ml water glass',
          aiGuidance: `Total today: ${loggedLiters}L / ${targetLiters}L`,
        });
        saveStore();

        const reply = await dispatchWhatsAppMessage({
          patient,
          sender: 'ai',
          category: 'water_reminder',
          text:
            `Thank you. One glass (250 ml) of water has been logged.\n\n` +
            `*Today:* ${loggedLiters} L of ${targetLiters} L (${patient.waterGlassesToday} glasses)`,
        });
        res.json({ patientMsg, reply, patient });
        return;
      }

      // Check if patient claims meal is done in text WITHOUT sending photo
      const claimsMealCompletedWithoutPhoto =
        detectedIntent === 'chat' &&
        (lower.includes('ate') ||
          lower.includes('finished') ||
          lower.includes('completed') ||
          lower.includes('khana kha liya') ||
          lower.includes('ho gaya')) &&
        !lower.includes('skip');

      if (claimsMealCompletedWithoutPhoto) {
        const reply = await dispatchWhatsAppMessage({
          patient,
          sender: 'ai',
          category: 'photo_required',
          text:
            `Thank you for the update.\n\n` +
            `A meal can only be marked as *Completed* once a photo of your plate is received. ` +
            `Please upload the meal photo in this chat.`,
        });
        res.json({ patientMsg, reply, patient });
        return;
      }

      // Call Gemini AI for immediate tailored guidance
      const recent = store.whatsappMessages
        .filter((m) => m.patientId === patient.id)
        .slice(-8);

      try {
        const aiOut = await generateWhatsAppDietGuidance(
          patient,
          detectedIntent,
          text,
          recent
        );

        if (
          detectedIntent === 'skip_meal' ||
          detectedIntent === 'cheat_day' ||
          detectedIntent === 'eating_out'
        ) {
          patient.specialEvents.push({
            id: `ev_${Date.now()}`,
            timestamp: new Date().toISOString(),
            type: detectedIntent,
            patientNote: text,
            aiGuidance: aiOut.eventSummary,
          });
          if (detectedIntent === 'skip_meal') {
            const today = getTodayDateStr();
            const pendingLog = patient.mealLogs.find(
              (l) =>
                l.date === today &&
                (l.status === 'reminder_sent' || l.status === 'overdue_nudging')
            );
            if (pendingLog) {
              pendingLog.status = 'skipped';
            }
          }
          saveStore();
        }

        const reply = await dispatchWhatsAppMessage({
          patient,
          sender: 'ai',
          category: categoryMap[detectedIntent],
          text: aiOut.replyText,
        });
        res.json({ patientMsg, reply, patient });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'AI assistant error.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/whatsapp/:patientId/upload-photo',
    requirePatientAccess,
    async (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find((p) => p.id === req.params.patientId)!;
      const { mealLogId, imageDataUrl, sampleAssetPath, caption } = req.body ?? {};
      const mealLog = findMealLogForPhoto(
        patient,
        typeof mealLogId === 'string' ? mealLogId : undefined
      );

      if (!mealLog) {
        res.status(400).json({ error: 'No pending meal slot available to attach a photo.' });
        return;
      }

      let resolvedDataUrl = '';
      let mimeType = 'image/jpeg';
      let base64Data = '';

      if (typeof imageDataUrl === 'string' && imageDataUrl.startsWith('data:image/')) {
        const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
          imageDataUrl
        );
        if (!match) {
          res.status(400).json({ error: 'Unsupported image format. Use JPG, PNG, or WebP.' });
          return;
        }
        mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
        base64Data = match[2];
        resolvedDataUrl = imageDataUrl;
      } else if (typeof sampleAssetPath === 'string' && sampleAssetPath.startsWith('/src/assets/images/')) {
        const assetsBase = path.resolve(process.cwd(), 'src', 'assets', 'images');
        const filename = path.basename(sampleAssetPath);
        const resolvedFile = path.resolve(assetsBase, filename);
        if (!resolvedFile.startsWith(assetsBase + path.sep) || !fs.existsSync(resolvedFile)) {
          res.status(400).json({ error: 'Sample meal image not found.' });
          return;
        }
        const buf = fs.readFileSync(resolvedFile);
        base64Data = buf.toString('base64');
        mimeType = 'image/jpeg';
        resolvedDataUrl = `data:image/jpeg;base64,${base64Data}`;
      } else {
        res.status(400).json({ error: 'A meal photo is required to complete a meal.' });
        return;
      }

      try {
        const result = await submitMealPhoto({
          patient,
          mealLog,
          base64Data,
          mimeType,
          imageDataUrl: resolvedDataUrl,
          caption: typeof caption === 'string' ? caption : undefined,
        });
        res.json({
          verified: result.verified,
          patientMsg: result.patientMsg,
          reply: result.reply,
          verdict: result.verdict,
          patient,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Photo verification failed.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/whatsapp/:patientId/simulate-reminder',
    requirePatientAccess,
    async (req: AuthenticatedRequest, res) => {
      const store = getStore();
      const patient = store.patients.find((p) => p.id === req.params.patientId)!;
      if (!patient.dietPlan || patient.dietPlan.status !== 'approved') {
        res.status(400).json({ error: 'Doctor must approve the monthly diet plan first.' });
        return;
      }

      ensureTodayMealLogs(patient);
      const today = getTodayDateStr();
      const doctor = store.doctors.find((d) => d.id === patient.doctorId);
      const { type, mealLogId } = req.body ?? {};

      if (type === 'water_reminder') {
        const msg = await dispatchWhatsAppMessage({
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
        res.json({ message: msg, patient });
        return;
      }

      const targetLog =
        patient.mealLogs.find((m) => m.id === mealLogId) ||
        patient.mealLogs.find(
          (m) => m.date === today && m.status !== 'completed_photo_verified' && m.status !== 'skipped'
        );

      if (!targetLog) {
        res.status(400).json({ error: 'All meals for today are already photo-verified!' });
        return;
      }


      if (type === 'nudge') {
        targetLog.nudgeCount += 1;
        targetLog.lastNudgeAt = new Date().toISOString();
        targetLog.status = 'overdue_nudging';
        saveStore();
        const msg = await sendMealReminder({ patient, log: targetLog, stage: 'follow_up' });
        res.json({ message: msg, patient });
        return;
      }

      // Default: 1-Hour-Before Meal Reminder
      targetLog.preMealReminderSentAt = new Date().toISOString();
      if (targetLog.status === 'scheduled') {
        targetLog.status = 'reminder_sent';
      }
      saveStore();
      const msg = await sendMealReminder({ patient, log: targetLog, stage: 'pre_meal' });
      res.json({ message: msg, patient });
    }
  );

  // ---------------------------------------------------------------------------
  // Real Meta WhatsApp Cloud API Webhook Endpoints (when connected)
  // ---------------------------------------------------------------------------
  app.get('/api/webhooks/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim();

    if (mode === 'subscribe' && expectedToken && typeof token === 'string' && token.trim() === expectedToken) {
      res.status(200).send(challenge);
      return;
    }
    res.sendStatus(403);
  });

  app.post('/api/webhooks/whatsapp', async (req, res) => {
    console.log(`Webhook POST received (${req.headers['content-length'] ?? '?'} bytes)`);
    // C2: sirf Meta ka signed payload hi accept karo. Verify fail = reject.
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
    const signature = req.headers['x-hub-signature-256'];
    const sig = verifyWebhookSignature(
      rawBody,
      typeof signature === 'string' ? signature : undefined
    );
    if (!sig.ok) {
      console.warn('Rejected WhatsApp webhook (signature):', sig.reason);
      res.sendStatus(403);
      return;
    }
    if (sig.reason === 'no-secret-configured') {
      console.warn(
        'WHATSAPP_APP_SECRET set nahi — webhook signature verify nahi ho rahi. Production me yeh zaroor set karo.'
      );
    }
    const work = handleInboundWhatsAppPayload(req.body).catch((err) => {
      console.error('WhatsApp webhook error:', err);
    });
    inFlightWebhooks.add(work);
    await work;
    inFlightWebhooks.delete(work);
    res.sendStatus(200);
  });

  // ---------------------------------------------------------------------------
  // Grok Bot Direct WhatsApp Integration Endpoints
  // ---------------------------------------------------------------------------
  function verifyBotKey(req: express.Request): boolean {
    const provided =
      (typeof req.headers['x-bot-secret'] === 'string' && req.headers['x-bot-secret'].trim()) ||
      (typeof req.query.key === 'string' && req.query.key.trim()) ||
      '';
    if (!provided) return false;

    const envBotSecret = process.env.GROK_BOT_SECRET?.trim();
    if (envBotSecret && verifyPlaintextSecretConstantTime(provided, envBotSecret)) {
      return true;
    }
    const store = getStore();
    if (store.grokBotKeyHash && store.grokBotKeySalt) {
      return verifySecret(provided, store.grokBotKeyHash, store.grokBotKeySalt);
    }
    return false;
  }

  app.post('/api/bot/whatsapp', async (req, res) => {
    if (!verifyBotKey(req)) {
      res.status(401).json({
        error: 'Invalid or missing Grok Bot key. Generate a Bot Key in Grok Admin -> WhatsApp Integration.',
      });
      return;
    }

    try {
      const store = getStore();
      const rawPhone = String(req.body?.phone || req.body?.from || '').trim();
      const messageText = String(req.body?.message || req.body?.text || '').trim();
      const rawImage = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';

      const incomingDigits = normalizePhoneDigits(rawPhone);
      if (!incomingDigits) {
        res.status(400).json({ error: 'phone is required (e.g., +917774021707).' });
        return;
      }

      const patient = store.patients.find((p) => {
        const pDigits = normalizePhoneDigits(p.whatsappNumber);
        return (
          pDigits.endsWith(incomingDigits.slice(-10)) ||
          incomingDigits.endsWith(pDigits.slice(-10))
        );
      });

      if (!patient) {
        res.status(404).json({
          ok: false,
          error: 'No connected Nutriz patient found for this WhatsApp number.',
        });
        return;
      }

      ensureTodayMealLogs(patient);

      // Handle meal photo submission from Grok Bot — same completion path as an in-app upload.
      if (rawImage) {
        let mimeType =
          typeof req.body?.mimeType === 'string' && req.body.mimeType.startsWith('image/')
            ? req.body.mimeType
            : 'image/jpeg';
        let base64Data = rawImage;
        const dataUrlMatch = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
          rawImage
        );
        if (dataUrlMatch) {
          mimeType = dataUrlMatch[1] === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1];
          base64Data = dataUrlMatch[2];
        } else {
          base64Data = rawImage.replace(/\s/g, '');
        }
        if (mimeType === 'image/jpg') mimeType = 'image/jpeg';

        const mealLog = findMealLogForPhoto(patient);
        if (!mealLog) {
          const replyText = 'All scheduled meals for today are already photo-verified!';
          res.json({
            ok: true,
            matchedPatient: { patientCode: patient.patientCode, fullName: patient.fullName },
            mealVerified: true,
            reply: replyText,
          });
          return;
        }

        const result = await submitMealPhoto({
          patient,
          mealLog,
          base64Data,
          mimeType,
          imageDataUrl: `data:${mimeType};base64,${base64Data}`,
          caption: messageText || undefined,
        });
        res.json({
          ok: true,
          matchedPatient: { patientCode: patient.patientCode, fullName: patient.fullName },
          mealVerified: result.verified,
          reply: result.reply.text,
        });
        return;
      }

      if (!messageText) {
        res.status(400).json({ error: 'message or imageBase64 is required.' });
        return;
      }

      const lower = messageText.toLowerCase();
      let intent: 'skip_meal' | 'cheat_day' | 'eating_out' | 'chat' = 'chat';
      if (lower.includes('skip') || lower.includes('miss')) intent = 'skip_meal';
      else if (lower.includes('cheat')) intent = 'cheat_day';
      else if (lower.includes('bahar') || lower.includes('outside') || lower.includes('restaurant'))
        intent = 'eating_out';

      await dispatchWhatsAppMessage({
        patient,
        sender: 'patient',
        category: intent,
        text: messageText,
      });

      const recent = store.whatsappMessages.filter((m) => m.patientId === patient.id).slice(-8);
      const aiOut = await generateWhatsAppDietGuidance(patient, intent, messageText, recent);
      if (intent !== 'chat') {
        patient.specialEvents.push({
          id: `ev_${Date.now()}`,
          timestamp: new Date().toISOString(),
          type: intent,
          patientNote: messageText,
          aiGuidance: aiOut.eventSummary,
        });
        saveStore();
      }
      const replyMsg = await dispatchWhatsAppMessage({
        patient,
        sender: 'ai',
        category: intent,
        text: aiOut.replyText,
      });

      res.json({
        ok: true,
        matchedPatient: { patientCode: patient.patientCode, fullName: patient.fullName },
        mealVerified: false,
        reply: replyMsg.text,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bot webhook error.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/bot/outbox', (req, res) => {
    if (!verifyBotKey(req)) {
      res.status(401).json({ error: 'Invalid or missing Grok Bot key.' });
      return;
    }
    const store = getStore();
    const since = typeof req.query.since === 'string' ? Date.parse(req.query.since) : 0;
    const outbound = store.whatsappMessages
      .filter((m) => m.sender !== 'patient' && (!since || Date.parse(m.timestamp) > since))
      .slice(-50)
      .map((m) => {
        const patient = store.patients.find((p) => p.id === m.patientId);
        return {
          id: m.id,
          phone: patient?.whatsappNumber ?? '',
          patientCode: patient?.patientCode ?? '',
          patientName: patient?.fullName ?? '',
          category: m.category,
          message: m.text,
          timestamp: m.timestamp,
        };
      });
    res.json({ messages: outbound });
  });

  // Background 1-hour-before + water + persistent meal-photo nudge scheduler
  setInterval(() => {
    runReminderSchedulerTick().catch((err) => {
      console.error('Scheduler tick error:', err);
    });
  }, 30000);

  // ---------------------------------------------------------------------------
  // Vite Middleware (Dev) or Static Serve (Prod)
  // ---------------------------------------------------------------------------
  // Android app (TWA) verifies the site with this file; then it opens full screen without the URL bar.
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    res.json(ASSET_LINKS);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // M1: default localhost — app poore WiFi/LAN se reachable na ho. Tunnel bhi
  // localhost:PORT se connect hota hai. Jahan bind badalna ho, HOST env do.
  const HOST = process.env.HOST?.trim() || '127.0.0.1';
  app.listen(PORT, HOST, () => {
    console.log(`Nutriz by Grok server listening on http://${HOST}:${PORT}`);
    // Meta verifies the callback by calling this server, so register only once it is listening.
    setTimeout(() => {
      void ensureWebhookSubscription()
        .then(() => ensureWabaSubscribed())
        .then(() => ensurePhoneWebhookOverride())
        .then(() => logWebhookRouting());
    }, 20_000);
  });
}

/** Patient messages still being answered. A deploy waits for them so no reply is lost mid-restart. */
const inFlightWebhooks = new Set<Promise<void>>();
const SHUTDOWN_GRACE_MS = 25_000;

process.on('SIGTERM', () => {
  const pending = [...inFlightWebhooks];
  if (pending.length > 0) console.log(`Shutdown: finishing ${pending.length} WhatsApp message(s) first.`);
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_GRACE_MS));
  Promise.race([Promise.allSettled(pending), timeout])
    .then(() => flushStore())
    .finally(() => process.exit(0));
});

startServer().catch((err) => {
  console.error('Failed to start Nutriz server:', err);
  process.exit(1);
});
