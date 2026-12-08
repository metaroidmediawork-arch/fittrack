import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  Camera,
  CheckCircle2,
  MessageCircle,
} from 'lucide-react';
import { apiRequest } from '../api.ts';
import { AuthSplit } from './PlatePreview.tsx';
import type { PatientProgressData, PatientRecord } from '../types.ts';

interface PatientPortalProps {
  activePatientId: string | null;
  activeToken: string | null;
  doctorPatients?: PatientRecord[];
  onPatientAuthenticated: (patientId: string, token: string) => void;
  onSelectPatientId?: (patientId: string) => void;
  onOpenWhatsAppCoach: () => void;
}

export const PatientPortal: React.FC<PatientPortalProps> = ({
  activePatientId,
  activeToken,
  doctorPatients,
  onPatientAuthenticated,
  onSelectPatientId,
  onOpenWhatsAppCoach,
}) => {
  // Patient sign-in state
  const [patientCodeInput, setPatientCodeInput] = useState('');
  const [phoneLast4Input, setPhoneLast4Input] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [progress, setProgress] = useState<PatientProgressData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [newWeightInput, setNewWeightInput] = useState('');
  const [weightNoteInput, setWeightNoteInput] = useState('');
  const [savingWeight, setSavingWeight] = useState(false);
  const [weightFeedback, setWeightFeedback] = useState<string | null>(null);

  const [activeSubTab, setActiveSubTab] = useState<'overview' | 'diet_plan' | 'gallery'>('overview');

  const fetchProgress = async (patientId: string, token: string, silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const data = await apiRequest<PatientProgressData>(
        `/api/patient/${patientId}/progress`,
        { token }
      );
      setProgress(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load your progress.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (activePatientId && activeToken) {
      fetchProgress(activePatientId, activeToken);
    }
  }, [activePatientId, activeToken]);

  const handlePatientLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoggingIn(true);
    try {
      const res = await apiRequest<{ token: string; patientId: string }>(
        '/api/auth/patient/login',
        {
          method: 'POST',
          body: {
            patientCode: patientCodeInput.trim().toUpperCase(),
            phoneLast4: phoneLast4Input.trim(),
          },
        }
      );
      onPatientAuthenticated(res.patientId, res.token);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatientId || !activeToken) return;
    const val = Number(newWeightInput);
    if (!Number.isFinite(val) || val < 20 || val > 350) {
      setWeightFeedback('Enter a valid weight in kg (20–350).');
      return;
    }
    setSavingWeight(true);
    setWeightFeedback(null);
    try {
      await apiRequest(`/api/patient/${activePatientId}/weight`, {
        method: 'POST',
        token: activeToken,
        body: { weightKg: val, note: weightNoteInput.trim() },
      });
      setNewWeightInput('');
      setWeightNoteInput('');
      setWeightFeedback('Weight check-in saved.');
      await fetchProgress(activePatientId, activeToken, true);
    } catch (err) {
      setWeightFeedback(err instanceof Error ? err.message : 'Could not save weight.');
    } finally {
      setSavingWeight(false);
    }
  };

  if (!activePatientId || !activeToken) {
    return (
      <AuthSplit
        kicker="Patient"
        title="Sign in"
        titleId="patient-sign-in"
        lede="Patient code from the WhatsApp message, and the last 4 digits of that phone number."
      >
        <form onSubmit={handlePatientLogin} className="space-y-4" aria-labelledby="patient-sign-in">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="patient-code" className="text-[13px] text-ink-soft">
              Patient code
            </label>
            <input
              id="patient-code"
              name="patientCode"
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              value={patientCodeInput}
              onChange={(e) => setPatientCodeInput(e.target.value.toUpperCase())}
              placeholder="PT-101"
              className="h-10 w-full px-3 text-sm font-mono border border-ink/15 rounded-lg bg-paper"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="patient-phone-last4" className="text-[13px] text-ink-soft">
              Last 4 digits of the phone
            </label>
            <input
              id="patient-phone-last4"
              name="phoneLast4"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={phoneLast4Input}
              onChange={(e) => setPhoneLast4Input(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="3210"
              className="h-10 w-full px-3 text-sm font-mono border border-ink/15 rounded-lg bg-paper"
              required
            />
          </div>
          {loginError && (
            <div role="alert" className="text-[13px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {loginError}
            </div>
          )}
          <button
            type="submit"
            disabled={loggingIn}
            className="h-11 px-5 bg-herb hover:bg-herb-deep text-white text-sm font-medium rounded-lg disabled:opacity-60"
          >
            {loggingIn ? 'Signing in' : 'Sign in'}
          </button>
        </form>
      </AuthSplit>
    );
  }

  if (loading && !progress) {
    return (
      <div className="py-16 text-center text-sm text-slate-500">
        Loading your FitTrack progress dashboard…
      </div>
    );
  }

  if (loadError || !progress) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
        <div className="text-sm font-medium text-red-700">
          {loadError || 'Unable to load patient progress.'}
        </div>
      </div>
    );
  }

  const { patient, doctorName, clinicName, todayLogs, weightHistory, metrics } = progress;
  const plan = patient.dietPlan;
  const verifiedPhotos = [...patient.mealLogs]
    .filter((m) => m.status === 'completed_photo_verified' && m.photoDataUrl)
    .reverse();

  // Compute Weight SVG Chart coordinates
  const allWeights = [
    ...weightHistory.map((w) => w.weightKg),
    metrics.targetWeightKg,
  ];
  const minW = Math.floor(Math.min(...allWeights) - 2);
  const maxW = Math.ceil(Math.max(...allWeights) + 2);
  const spanW = Math.max(1, maxW - minW);
  const chartWidth = 520;
  const chartHeight = 170;
  const padX = 36;
  const padY = 20;
  const plotW = chartWidth - padX * 2;
  const plotH = chartHeight - padY * 2;

  const points = weightHistory.map((entry, idx) => {
    const x =
      weightHistory.length === 1
        ? padX + plotW / 2
        : padX + (idx / (weightHistory.length - 1)) * plotW;
    const y = padY + ((maxW - entry.weightKg) / spanW) * plotH;
    return { x, y, entry };
  });

  const targetY = padY + ((maxW - metrics.targetWeightKg) / spanW) * plotH;
  const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(' ');
  const remainingToGoalKg = Number((metrics.currentWeightKg - metrics.targetWeightKg).toFixed(1));

  return (
    <div className="space-y-6">
      {/* Top Header & Patient Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[40px] sm:text-[52px] text-ink">
              {patient.fullName}
            </h1>
            <span className="font-mono text-xs text-slate-500">{patient.patientCode}</span>
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
            <span>{patient.packageName}</span>
            <span aria-hidden="true">·</span>
            <span>
              {doctorName} ({clinicName})
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Day {metrics.cycleDayNumber} of {metrics.cycleDurationDays}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {plan?.status === 'approved'
                ? 'Plan Active'
                : plan?.status === 'pending_approval'
                  ? 'Awaiting Dietician Approval'
                  : 'Plan Generating'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap shrink-0">
          {doctorPatients && doctorPatients.length > 0 && onSelectPatientId && (
            <select
              value={activePatientId}
              onChange={(e) => onSelectPatientId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              {doctorPatients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} ({p.patientCode})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={onOpenWhatsAppCoach}
            className="inline-flex items-center gap-2 h-10 px-4 bg-herb hover:bg-herb-deep text-white text-sm font-medium rounded-full whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            Open WhatsApp Coach
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="shelf" aria-label="Progress">
        <div className="w-[280px] min-h-[168px] rounded-[28px] bg-lake p-6 flex items-center gap-5">
          <div
            className="adherence-ring shrink-0"
            style={{ ['--p' as string]: `${Math.max(0, Math.min(100, metrics.adherencePercent))}%` }}
            role="img"
            aria-label={`${metrics.adherencePercent} percent of meals photo verified`}
          >
            <span>{metrics.adherencePercent}%</span>
          </div>
          <div>
            <div className="text-sm text-ink">Meal adherence</div>
            <div className="mt-1 text-sm text-ink-soft tabular-nums">
              {metrics.photoVerifiedMeals} of {metrics.totalTrackedMeals} photos
            </div>
          </div>
        </div>
        <div className="w-[240px] min-h-[168px] rounded-[28px] bg-mint p-6 shadow-[0_12px_36px_rgba(10,61,102,0.08)]">
          <div className="text-sm text-ink-soft">Weight</div>
          <div className="mt-3 text-[36px] font-semibold tracking-[-0.03em] tabular-nums leading-none">
            {metrics.currentWeightKg}
          </div>
          <div className="mt-2 text-sm text-ink-soft">
            Goal {metrics.targetWeightKg} kg
            {remainingToGoalKg > 0
              ? `, ${remainingToGoalKg} kg to go`
              : remainingToGoalKg < 0
                ? `, ${Math.abs(remainingToGoalKg)} kg under goal`
                : ', goal reached'}
          </div>
        </div>
        <div className="w-[240px] min-h-[168px] rounded-[28px] bg-foam p-6 shadow-[0_12px_36px_rgba(10,61,102,0.08)]">
          <div className="text-sm text-ink-soft">Water today</div>
          <div className="mt-3 text-[36px] font-semibold tracking-[-0.03em] tabular-nums leading-none">
            {(patient.waterGlassesToday * 0.25).toFixed(1)}
          </div>
          <div className="mt-2 text-sm text-ink-soft">
            litres, {patient.waterGlassesToday} of {metrics.waterTargetGlasses} glasses
          </div>
        </div>
        <div className="w-[240px] min-h-[168px] rounded-[28px] bg-peri p-6 shadow-[0_12px_36px_rgba(10,61,102,0.08)]">
          <div className="text-sm text-ink-soft">This month</div>
          <div className="mt-3 text-[36px] font-semibold tracking-[-0.03em] tabular-nums leading-none">
            {metrics.cycleDayNumber}
          </div>
          <div className="mt-2 text-sm text-ink-soft">
            of {metrics.cycleDurationDays} days, {metrics.daysRemaining} left
          </div>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          { id: 'overview', label: 'Today' },
          { id: 'diet_plan', label: 'Diet plan' },
          { id: 'gallery', label: `Photos (${verifiedPhotos.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveSubTab(tab.id as typeof activeSubTab)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === tab.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeSubTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] gap-6 items-start">
          {/* Weight Progression Chart + Check-in Form */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base text-ink">Weight</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Start: {metrics.startingWeightKg} kg · Net change:{' '}
                  <span className="font-mono">
                    {metrics.weightChangeKg > 0
                      ? `+${metrics.weightChangeKg}`
                      : metrics.weightChangeKg}{' '}
                    kg
                  </span>
                </p>
              </div>
              <span className="text-xs font-mono text-emerald-700">
                Target {metrics.targetWeightKg} kg
              </span>
            </div>

            <div className="border border-slate-100 rounded-lg bg-slate-50/50 p-3">
              <svg
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                className="w-full h-44 overflow-visible"
                role="img"
                aria-label="Weight progress chart"
              >
                {/* Target Weight Dashed Line */}
                <line
                  x1={padX}
                  x2={chartWidth - padX}
                  y1={targetY}
                  y2={targetY}
                  stroke="#3d9e96"
                  strokeDasharray="4 4"
                  strokeWidth="1.5"
                />
                <text
                  x={chartWidth - padX}
                  y={targetY - 5}
                  textAnchor="end"
                  className="fill-teal-700 text-[10px] font-mono"
                >
                  Goal {metrics.targetWeightKg}kg
                </text>

                {/* Min/Max Y labels */}
                <text x={4} y={padY + 4} className="fill-slate-400 text-[10px] font-mono">
                  {maxW}kg
                </text>
                <text
                  x={4}
                  y={chartHeight - padY + 4}
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {minW}kg
                </text>

                {/* Weight Line */}
                {points.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="#0a3d66"
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={polylinePoints}
                  />
                )}

                {/* Weight Points */}
                {points.map((pt, i) => (
                  <g key={pt.entry.id}>
                    <circle cx={pt.x} cy={pt.y} r="4" fill="#0a4f8c" stroke="#ffffff" strokeWidth="1.5" />
                    <text
                      x={pt.x}
                      y={pt.y - 10}
                      textAnchor="middle"
                      className="fill-slate-800 text-[10px] font-mono font-medium"
                    >
                      {pt.entry.weightKg}
                    </text>
                    {(i === 0 || i === points.length - 1 || points.length <= 5) && (
                      <text
                        x={pt.x}
                        y={chartHeight - 2}
                        textAnchor="middle"
                        className="fill-slate-400 text-[9px] font-mono"
                      >
                        {pt.entry.date.slice(5)}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
            </div>

            {/* Log Weight Form */}
            <form onSubmit={handleLogWeight} className="border-t border-slate-200 pt-4 space-y-3">
              <div className="text-xs font-semibold text-slate-900">Log Today&apos;s Weight Check-In</div>
              <div className="grid grid-cols-1 sm:grid-cols-[120px_1fr_auto] gap-2.5">
                <input
                  type="number"
                  step="0.1"
                  value={newWeightInput}
                  onChange={(e) => setNewWeightInput(e.target.value)}
                  placeholder="e.g. 71.4"
                  className="px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  required
                />
                <input
                  type="text"
                  value={weightNoteInput}
                  onChange={(e) => setWeightNoteInput(e.target.value)}
                  placeholder="Optional note (e.g., Morning empty stomach)"
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="submit"
                  disabled={savingWeight}
                  className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  {savingWeight ? 'Saving…' : 'Save Weight'}
                </button>
              </div>
              {weightFeedback && (
                <div className="text-xs text-teal-800">{weightFeedback}</div>
              )}
            </form>
          </div>

          {/* Today's Meal Checklist & Special Events */}
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base text-ink">Meals</h2>
                <span className="font-mono text-xs text-slate-500">
                  {todayLogs.filter((l) => l.status === 'completed_photo_verified').length}/
                  {todayLogs.length} Photo Verified
                </span>
              </div>

              {!plan || plan.status !== 'approved' ? (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                  Your 30-day diet plan is currently awaiting final review from {doctorName}. Once
                  approved, your daily schedule and photo verification checklist will appear here.
                </div>
              ) : (
                <div className="shelf">
                  {todayLogs.map((log) => {
                    const isVerified = log.status === 'completed_photo_verified';
                    const isOverdue = log.status === 'overdue_nudging';
                    const isReminder = log.status === 'reminder_sent';
                    const isSkipped = log.status === 'skipped';

                    return (
                      <div
                        key={log.id}
                        className={`w-[220px] min-h-[148px] rounded-[24px] p-4 flex flex-col ${
                          isVerified
                            ? 'bg-mint'
                            : isOverdue
                              ? 'bg-peri'
                              : isReminder
                                ? 'bg-lake'
                                : 'bg-foam'
                        }`}
                      >
                        <div className="ft-time">{log.scheduledTime}</div>
                        <div className="mt-2 text-[17px] font-semibold tracking-[-0.02em]">{log.slotName}</div>
                        <div className="text-sm text-ink-soft line-clamp-2">{log.plannedTitle}</div>
                        <div className="mt-auto pt-3">
                          {isVerified ? (
                            <span className="pill pill-done">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Photo verified
                            </span>
                          ) : isOverdue ? (
                            <button
                              type="button"
                              onClick={onOpenWhatsAppCoach}
                              className="pill pill-miss"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              Photo due ({log.nudgeCount}x)
                            </button>
                          ) : isReminder ? (
                            <button
                              type="button"
                              onClick={onOpenWhatsAppCoach}
                              className="pill pill-wait"
                            >
                              1-Hr Alert Sent
                            </button>
                          ) : isSkipped ? (
                            <span className="pill pill-miss">Skipped</span>
                          ) : (
                            <span className="pill bg-foam text-ink">Scheduled</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Recent Logged Events (Hydration / Skip / Cheat / Eating Out) */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm text-ink">Notes from WhatsApp</h2>
                <span className="font-mono text-xs text-slate-500">
                  {patient.specialEvents.length} logged
                </span>
              </div>
              {patient.specialEvents.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No water logs or meal adjustments recorded yet. Use WhatsApp Coach to log water,
                  meal photos, or ask about skipped meals and eating out.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                  {[...patient.specialEvents]
                    .reverse()
                    .slice(0, 6)
                    .map((ev) => (
                      <div key={ev.id} className="py-2.5 text-xs space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-900 capitalize">
                            {ev.type.replace('_', ' ')}
                          </span>
                          <span className="font-mono text-slate-400">
                            {new Date(ev.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <div className="text-slate-600">{ev.aiGuidance}</div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'diet_plan' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          {!plan ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Your AI monthly diet plan is being prepared.
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">{plan.planTitle}</h2>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    Cycle: {plan.cycleStartDate} → {plan.cycleEndDate} · {plan.dailyCaloriesTarget}{' '}
                    kcal/day · P {plan.proteinTargetGrams}g / C {plan.carbsTargetGrams}g / F{' '}
                    {plan.fatTargetGrams}g · Water {plan.waterTargetLiters}L
                  </p>
                </div>
                <span
                  className={`text-xs font-semibold ${
                    plan.status === 'approved' ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {plan.status === 'approved'
                    ? `Approved by ${doctorName}`
                    : 'Awaiting Dietician Approval'}
                </span>
              </div>

              <p className="text-sm text-slate-600 leading-relaxed">{plan.clinicalSummary}</p>

              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Time</th>
                      <th className="py-2.5 px-4">Meal Slot</th>
                      <th className="py-2.5 px-4">Recommended Food & Portion</th>
                      <th className="py-2.5 px-4 text-right">Calories</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {plan.dailyMeals.map((slot) => (
                      <tr key={slot.id}>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {slot.scheduledTime}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                          {slot.slotName}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{slot.title}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {slot.items.join(' · ')} ({slot.portionNote})
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                          {slot.calories} kcal
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-lg p-4 space-y-2">
                  <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <CalendarDays className="w-3.5 h-3.5 text-teal-700" />
                    4-Week Monthly Progression
                  </div>
                  {plan.weeklyRotations.map((w) => (
                    <div key={w.weekNumber} className="text-xs text-slate-600">
                      <strong className="text-slate-900">
                        Week {w.weekNumber} ({w.theme}):
                      </strong>{' '}
                      {w.swapNotes}
                    </div>
                  ))}
                </div>
                <div className="border border-slate-200 rounded-lg p-4 space-y-2">
                  <div className="text-xs font-semibold text-slate-900">Foods to Avoid & Dietician Notes</div>
                  <div className="text-xs text-slate-600">
                    <strong>Avoid:</strong> {plan.avoidList.join(', ') || 'Refined sugar, deep-fried snacks'}
                  </div>
                  {plan.doctorNotes && (
                    <div className="text-xs text-teal-900 bg-teal-50 rounded p-2 mt-2">
                      <strong>{doctorName}:</strong> {plan.doctorNotes}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {activeSubTab === 'gallery' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                My Photo-Verified Meals
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Every meal photo verified by FitTrack AI appears here and counts toward your monthly adherence.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenWhatsAppCoach}
              className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg whitespace-nowrap"
            >
              Send Meal Photo
            </button>
          </div>

          {verifiedPhotos.length === 0 ? (
            <div className="py-16 text-center space-y-3 rounded-[28px] bg-peri">
              <Camera className="w-8 h-8 text-herb mx-auto" aria-hidden="true" />
              <div className="text-[20px] font-semibold tracking-[-0.02em] text-ink">No meal photos yet</div>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Open WhatsApp Coach and upload a meal photo after eating to verify it and boost your
                adherence score.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {verifiedPhotos.map((meal) => (
                <div
                  key={meal.id}
                  className="border border-slate-200 rounded-xl overflow-hidden bg-white flex flex-col"
                >
                  <img
                    src={meal.photoDataUrl}
                    alt={meal.slotName}
                    className="w-full h-44 object-cover border-b border-slate-200"
                  />
                  <div className="p-4 space-y-1.5 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        {meal.slotName} ({meal.scheduledTime})
                      </span>
                      <span
                        className={`font-medium ${
                          meal.aiComplianceMatch === 'matched'
                            ? 'text-emerald-700'
                            : meal.aiComplianceMatch === 'partial'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {meal.aiComplianceMatch === 'matched'
                          ? 'On Plan'
                          : meal.aiComplianceMatch === 'partial'
                            ? 'Partial Match'
                            : 'Off Plan'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 font-mono">
                      {meal.date} ·{' '}
                      {meal.photoSubmittedAt
                        ? new Date(meal.photoSubmittedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : ''}
                    </div>
                    {meal.aiPhotoVerdict && (
                      <p className="text-xs text-slate-600 leading-relaxed pt-1">
                        {meal.aiPhotoVerdict}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
