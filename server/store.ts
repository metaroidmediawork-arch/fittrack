import fs from 'fs';
import path from 'path';
import type { DoctorAccount, PatientRecord, WhatsAppMessage } from '../src/types.ts';
import { createPgQuery, createStatePersistence, type StatePersistence } from './dbPersist.ts';

export interface StoredDoctor extends DoctorAccount {
  passwordHash: string;
  passwordSalt: string;
}

export interface DatabaseState {
  adminCredentialHash: string | null;
  adminCredentialSalt: string | null;
  grokBotWebhookUrl: string | null;
  grokBotKeyHash: string | null;
  grokBotKeySalt: string | null;
  doctors: StoredDoctor[];
  patients: PatientRecord[];
  whatsappMessages: WhatsAppMessage[];
}

// JSON on local disk. Cloud Run can wipe this directory when the instance restarts. See the README.
const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.resolve(DATA_DIR, 'fittrack-db.json');

const EMPTY_STATE: DatabaseState = {
  adminCredentialHash: null,
  adminCredentialSalt: null,
  grokBotWebhookUrl: null,
  grokBotKeyHash: null,
  grokBotKeySalt: null,
  doctors: [],
  patients: [],
  whatsappMessages: [],
};

let state: DatabaseState = loadFromDisk();
let persistence: StatePersistence | null = null;

/** Loads the saved state from Postgres when DATABASE_URL is set. Call before serving requests. */
export async function initStore(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return;
  persistence = createStatePersistence(createPgQuery(url));
  const saved = await persistence.load();
  if (saved && typeof saved === 'object') {
    state = normalizeState(saved as Partial<DatabaseState>);
    console.log('FitTrack state loaded from Postgres.');
  } else {
    persistence.save(JSON.stringify(state));
    console.log('Postgres empty; seeded it with the current state.');
  }
}

export async function flushStore(): Promise<void> {
  if (persistence) await persistence.flush();
}

function loadFromDisk(): DatabaseState {
  try {
    if (!fs.existsSync(DB_FILE)) {
      return structuredClone(EMPTY_STATE);
    }
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    return normalizeState(JSON.parse(raw) as Partial<DatabaseState>);
  } catch (err) {
    console.error('Failed to read FitTrack store, starting clean:', err);
    return structuredClone(EMPTY_STATE);
  }
}

function normalizeState(parsed: Partial<DatabaseState>): DatabaseState {
  return {
      adminCredentialHash: parsed.adminCredentialHash ?? null,
      adminCredentialSalt: parsed.adminCredentialSalt ?? null,
      grokBotWebhookUrl: parsed.grokBotWebhookUrl ?? null,
      grokBotKeyHash: parsed.grokBotKeyHash ?? null,
      grokBotKeySalt: parsed.grokBotKeySalt ?? null,
      doctors: Array.isArray(parsed.doctors) ? parsed.doctors : [],
      patients: Array.isArray(parsed.patients) ? parsed.patients : [],
      whatsappMessages: Array.isArray(parsed.whatsappMessages) ? parsed.whatsappMessages : [],
  };
}

export function saveStore(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.error('Failed to write FitTrack store file:', err);
  }
  if (persistence) persistence.save(JSON.stringify(state));
}

export function getStore(): DatabaseState {
  return state;
}

export function sanitizeDoctor(doc: StoredDoctor): DoctorAccount {
  const { passwordHash: _h, passwordSalt: _s, ...publicDoc } = doc;
  return publicDoc;
}

const DEFAULT_APP_TIMEZONE = 'Asia/Kolkata';

let resolvedTimeZone: string | null = null;

/** Clinic clock for meal times and "today". Cloud Run is UTC, so this must not follow the server clock. */
export function getAppTimeZone(): string {
  if (resolvedTimeZone) return resolvedTimeZone;
  const requested = process.env.APP_TIMEZONE?.trim() || DEFAULT_APP_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: requested }).format(new Date());
    resolvedTimeZone = requested;
  } catch {
    console.warn(
      `Invalid APP_TIMEZONE "${requested}". Using ${DEFAULT_APP_TIMEZONE} for meal times and today's date.`
    );
    resolvedTimeZone = DEFAULT_APP_TIMEZONE;
  }
  return resolvedTimeZone;
}

export interface ZonedClock {
  year: string;
  month: string;
  day: string;
  hour: number;
  minute: number;
}

export function getZonedClock(date: Date = new Date(), timeZone: string = getAppTimeZone()): ZonedClock {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    hour12: false,
  });
  const map: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  let hour = Number(map.hour);
  if (!Number.isFinite(hour) || hour === 24) hour = 0;
  const minute = Number(map.minute);
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: Number.isFinite(minute) ? minute : 0,
  };
}

export function getTodayDateStr(now: Date = new Date()): string {
  const clock = getZonedClock(now);
  return `${clock.year}-${clock.month}-${clock.day}`;
}

/** Minutes since midnight in the app time zone. Meal and water times in the diet plan use this clock. */
export function getNowMinutesInAppZone(now: Date = new Date()): number {
  const clock = getZonedClock(now);
  return clock.hour * 60 + clock.minute;
}

export function addDaysDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** Whole calendar days from earlier YYYY-MM-DD to later YYYY-MM-DD, independent of the server time zone. */
export function diffCalendarDays(later: string, earlier: string): number {
  const [y1, m1, d1] = later.split('-').map(Number);
  const [y2, m2, d2] = earlier.split('-').map(Number);
  const utc1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const utc2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((utc1 - utc2) / (24 * 60 * 60 * 1000));
}

export function ensureTodayMealLogs(patient: PatientRecord): boolean {
  if (!patient.dietPlan || patient.dietPlan.status !== 'approved') {
    return false;
  }
  const today = getTodayDateStr();
  let changed = false;

  if (patient.waterDate !== today) {
    patient.waterDate = today;
    patient.waterGlassesToday = 0;
    patient.waterRemindersSentToday = [];
    changed = true;
  }

  for (const slot of patient.dietPlan.dailyMeals) {
    const exists = patient.mealLogs.some(
      (log) => log.date === today && log.mealSlotId === slot.id
    );
    if (!exists) {
      patient.mealLogs.push({
        id: `ml_${today}_${slot.id}_${Math.random().toString(36).slice(2, 7)}`,
        date: today,
        mealSlotId: slot.id,
        slotName: slot.slotName,
        scheduledTime: slot.scheduledTime,
        plannedTitle: slot.title,
        plannedCalories: slot.calories,
        status: 'scheduled',
        nudgeCount: 0,
      });
      changed = true;
    }
  }
  return changed;
}
