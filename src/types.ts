export type LicenseTier = 'Clinic Starter' | 'Multi-Practitioner' | 'Enterprise';

export type PackageType =
  | 'Weight Loss 30-Day Intensive'
  | 'PCOS & Hormonal Balance Monthly'
  | 'Diabetes Remission Monthly'
  | 'Lean Muscle & Metabolic Monthly'
  | 'Custom Clinical Monthly';

export type DietaryPreference =
  | 'Vegetarian'
  | 'Eggetarian'
  | 'Non-Vegetarian'
  | 'Vegan'
  | 'Jain';

export type Gender = 'Female' | 'Male' | 'Other';

export interface DoctorAccount {
  id: string;
  doctorCode: string;
  clinicName: string;
  doctorName: string;
  specialty: string;
  city: string;
  phone: string;
  licenseTier: LicenseTier;
  monthlyFeeInr: number;
  status: 'active' | 'suspended';
  createdAt: string;
  /** When the WhatsApp welcome went to the doctor's phone (ISO). */
  whatsappWelcomeSentAt?: string;
  /** Delivery channel or error of the last doctor welcome attempt. */
  whatsappWelcomeStatus?: string;
  whatsappWelcomeError?: string;
  /** Last time this doctor's phone messaged the FitTrack number (opens Meta's 24-hour window). */
  whatsappLastInboundAt?: string;
}

export interface MealSlot {
  id: string;
  slotName: string;
  scheduledTime: string; // HH:MM 24h format
  title: string;
  items: string[];
  portionNote: string;
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  prepReminderNote: string;
}

export interface WeeklyFocus {
  weekNumber: number;
  theme: string;
  swapNotes: string;
}

export interface DietPlan {
  id: string;
  planTitle: string;
  cycleDurationDays: number;
  cycleStartDate: string;
  cycleEndDate: string;
  dailyCaloriesTarget: number;
  proteinTargetGrams: number;
  carbsTargetGrams: number;
  fatTargetGrams: number;
  waterTargetLiters: number;
  waterReminderTimes: string[];
  clinicalSummary: string;
  avoidList: string[];
  dailyMeals: MealSlot[];
  weeklyRotations: WeeklyFocus[];
  status: 'pending_approval' | 'approved' | 'rejected';
  generatedAt: string;
  approvedAt?: string;
  doctorNotes?: string;
}

export type MealExecutionStatus =
  | 'scheduled'
  | 'reminder_sent'
  | 'overdue_nudging'
  | 'completed_photo_verified'
  | 'skipped';

export interface DailyMealLog {
  id: string;
  date: string; // YYYY-MM-DD
  mealSlotId: string;
  slotName: string;
  scheduledTime: string;
  plannedTitle: string;
  plannedCalories: number;
  status: MealExecutionStatus;
  preMealReminderSentAt?: string;
  nudgeCount: number;
  lastNudgeAt?: string;
  photoDataUrl?: string;
  photoSubmittedAt?: string;
  aiPhotoVerdict?: string;
  aiComplianceMatch?: 'matched' | 'partial' | 'off_plan';
  /** Patient's answer to the meal reminder buttons. */
  patientResponse?: 'yes' | 'no';
  patientResponseAt?: string;
  /** "No, not yet" schedules the same reminder again at this time (ISO). Persisted so restarts keep it. */
  reReminderAt?: string;
  /** How many "No, not yet" re-reminders were scheduled for this meal (capped). */
  reReminderCount?: number;
  lastReminderAt?: string;
}

export interface SpecialEventLog {
  id: string;
  timestamp: string;
  type: 'skip_meal' | 'cheat_day' | 'eating_out' | 'water_logged' | 'photo_rejected';
  patientNote: string;
  aiGuidance: string;
}

export type WhatsAppMessageCategory =
  | 'onboarding'
  | 'plan_approved'
  | 'meal_reminder_1hr'
  | 'water_reminder'
  | 'nudge'
  | 'photo_submission'
  | 'photo_verified'
  | 'photo_required'
  | 'skip_meal'
  | 'cheat_day'
  | 'eating_out'
  | 'chat';

export interface WhatsAppMessage {
  id: string;
  patientId: string;
  sender: 'system' | 'patient' | 'ai';
  category: WhatsAppMessageCategory;
  text: string;
  imageUrl?: string;
  timestamp: string;
  quickActions?: string[];
  deliveryChannel?: 'local_sandbox' | 'meta_cloud_api' | 'meta_template' | 'meta_error';
  /** Meta's error text when deliveryChannel is meta_error. Shown in Grok Admin. */
  deliveryError?: string;
  /** Inbound Meta message id, used to ignore webhook retries. */
  externalMessageId?: string;
  /** Outbound Meta message id (wamid) returned when Meta accepted the message. */
  metaMessageId?: string;
  /** Template actually used when sent outside the 24-hour window. */
  templateName?: string;
  /** Reply buttons attached to this message (meal reminders). */
  buttons?: { id: string; title: string }[];
}

export interface WeightEntry {
  id: string;
  date: string; // YYYY-MM-DD
  weightKg: number;
  note?: string;
}

export interface PatientRecord {
  id: string;
  doctorId: string;
  patientCode: string;
  fullName: string;
  whatsappNumber: string;
  age: number;
  gender: Gender;
  heightCm: number;
  currentWeightKg: number;
  targetWeightKg: number;
  weightHistory?: WeightEntry[];
  packageName: PackageType;
  packagePriceInr: number;
  packageStartDate: string;
  dietaryPreference: DietaryPreference;
  medicalConditions: string;
  requirements: string;
  waterGlassesToday: number;
  waterDate: string;
  waterRemindersSentToday: string[];
  whatsappConnected: boolean;
  dietPlan: DietPlan | null;
  mealLogs: DailyMealLog[];
  specialEvents: SpecialEventLog[];
  createdAt: string;
}

export interface PatientProgressData {
  patient: PatientRecord;
  doctorName: string;
  clinicName: string;
  todayLogs: DailyMealLog[];
  weightHistory: WeightEntry[];
  metrics: {
    cycleDayNumber: number;
    cycleDurationDays: number;
    daysRemaining: number;
    startingWeightKg: number;
    currentWeightKg: number;
    targetWeightKg: number;
    weightChangeKg: number;
    totalTrackedMeals: number;
    photoVerifiedMeals: number;
    pendingOrOverdueMeals: number;
    skippedMeals: number;
    adherencePercent: number;
    totalNudgesSent: number;
    waterTargetGlasses: number;
  };
}

export interface MonthlyPatientReport {
  patientId: string;
  patientName: string;
  patientCode: string;
  packageName: PackageType;
  packagePriceInr: number;
  planStatus: string;
  cycleStartDate: string;
  cycleEndDate: string;
  totalTrackedMeals: number;
  photoVerifiedMeals: number;
  pendingOrOverdueMeals: number;
  skippedMeals: number;
  adherencePercent: number;
  totalNudgesSent: number;
  waterGlassesToday: number;
  waterTargetGlasses: number;
  specialEventsCount: number;
  cheatDayCount: number;
  eatingOutCount: number;
  skipEventCount: number;
}
