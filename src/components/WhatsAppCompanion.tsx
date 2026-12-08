import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Camera,
  CheckCheck,
  Clock,
  Droplets,
  Loader2,
  Send,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../api.ts';
import { AuthSplit } from './PlatePreview.tsx';
import type { DailyMealLog, PatientRecord, WhatsAppMessage } from '../types.ts';

interface WhatsAppThreadResponse {
  patient: PatientRecord;
  clinicName: string;
  doctorName: string;
  todayLogs: DailyMealLog[];
  messages: WhatsAppMessage[];
}

interface WhatsAppCompanionProps {
  activePatientId: string | null;
  activeToken: string | null; // Can be adminToken, doctorToken, or patientToken
  doctorPatients?: PatientRecord[];
  onPatientAuthenticated: (patientId: string, token: string) => void;
  onSelectPatientId?: (patientId: string) => void;
}

const SAMPLE_PHOTOS = [
  {
    label: 'Test Breakfast (Moong Chilla + Curd)',
    path: '/src/assets/images/sample_breakfast_bowl_1796467661113.jpg',
  },
  {
    label: 'Test Lunch (Paneer + Dal + Roti)',
    path: '/src/assets/images/sample_lunch_thali_1796467662299.jpg',
  },
];

export const WhatsAppCompanion: React.FC<WhatsAppCompanionProps> = ({
  activePatientId,
  activeToken,
  doctorPatients,
  onPatientAuthenticated,
  onSelectPatientId,
}) => {
  // Standalone Patient Login form state
  const [patientCodeInput, setPatientCodeInput] = useState('');
  const [phoneLast4Input, setPhoneLast4Input] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [thread, setThread] = useState<WhatsAppThreadResponse | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);

  const [composerText, setComposerText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);

  const [selectedMealLogId, setSelectedMealLogId] = useState<string>('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [simulatingEvent, setSimulatingEvent] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchThread = async (patientId: string, token: string, silent = false) => {
    if (!silent) setLoadingThread(true);
    setThreadError(null);
    try {
      const data = await apiRequest<WhatsAppThreadResponse>(
        `/api/whatsapp/${patientId}/thread`,
        { token }
      );
      setThread(data);
      const nextPending = data.todayLogs.find(
        (l) => l.status !== 'completed_photo_verified' && l.status !== 'skipped'
      );
      if (nextPending && !selectedMealLogId) {
        setSelectedMealLogId(nextPending.id);
      }
    } catch (err) {
      setThreadError(err instanceof Error ? err.message : 'Unable to load WhatsApp thread.');
    } finally {
      if (!silent) setLoadingThread(false);
    }
  };

  useEffect(() => {
    if (activePatientId && activeToken) {
      fetchThread(activePatientId, activeToken);
      const interval = setInterval(() => {
        fetchThread(activePatientId, activeToken, true);
      }, 12000);
      return () => clearInterval(interval);
    }
  }, [activePatientId, activeToken]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread?.messages.length]);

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

  const sendMessage = async (
    text: string,
    intent?: 'skip_meal' | 'cheat_day' | 'eating_out' | 'water_logged' | 'chat',
    buttonId?: string
  ) => {
    if (!activePatientId || !activeToken || !text.trim()) return;
    setSendingMsg(true);
    setThreadError(null);
    try {
      await apiRequest(`/api/whatsapp/${activePatientId}/message`, {
        method: 'POST',
        token: activeToken,
        body: { text: text.trim(), intent, buttonId },
      });
      setComposerText('');
      await fetchThread(activePatientId, activeToken, true);
    } catch (err) {
      setThreadError(err instanceof Error ? err.message : 'Message failed.');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activePatientId || !activeToken) return;
    e.target.value = '';

    setUploadingPhoto(true);
    setThreadError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
      });

      await apiRequest(`/api/whatsapp/${activePatientId}/upload-photo`, {
        method: 'POST',
        token: activeToken,
        body: {
          mealLogId: selectedMealLogId || undefined,
          imageDataUrl: dataUrl,
          caption: 'Sent meal photo',
        },
      });
      await fetchThread(activePatientId, activeToken, true);
    } catch (err) {
      setThreadError(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSamplePhotoUpload = async (samplePath: string, label: string) => {
    if (!activePatientId || !activeToken) return;
    setUploadingPhoto(true);
    setThreadError(null);
    try {
      await apiRequest(`/api/whatsapp/${activePatientId}/upload-photo`, {
        method: 'POST',
        token: activeToken,
        body: {
          mealLogId: selectedMealLogId || undefined,
          sampleAssetPath: samplePath,
          caption: label,
        },
      });
      await fetchThread(activePatientId, activeToken, true);
    } catch (err) {
      setThreadError(err instanceof Error ? err.message : 'Sample photo verification failed.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSimulateReminder = async (
    type: 'meal_reminder_1hr' | 'water_reminder' | 'nudge'
  ) => {
    if (!activePatientId || !activeToken) return;
    setSimulatingEvent(true);
    setThreadError(null);
    try {
      await apiRequest(`/api/whatsapp/${activePatientId}/simulate-reminder`, {
        method: 'POST',
        token: activeToken,
        body: {
          type,
          mealLogId: selectedMealLogId || undefined,
        },
      });
      await fetchThread(activePatientId, activeToken, true);
    } catch (err) {
      setThreadError(err instanceof Error ? err.message : 'Reminder trigger failed.');
    } finally {
      setSimulatingEvent(false);
    }
  };

  if (!activePatientId || !activeToken) {
    return (
      <AuthSplit
        kicker="WhatsApp"
        title="Sign in"
        titleId="whatsapp-sign-in"
        lede="Same patient code and last 4 digits. This opens the meal thread."
      >
        <form onSubmit={handlePatientLogin} className="space-y-4" aria-labelledby="whatsapp-sign-in">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="wa-patient-code" className="text-[13px] text-ink-soft">
              Patient code
            </label>
            <input
              id="wa-patient-code"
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
            <label htmlFor="wa-phone-last4" className="text-[13px] text-ink-soft">
              Last 4 digits of the phone
            </label>
            <input
              id="wa-phone-last4"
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
            {loggingIn ? 'Opening' : 'Open thread'}
          </button>
        </form>
      </AuthSplit>
    );
  }

  const patient = thread?.patient;
  const plan = patient?.dietPlan;
  const todayLogs = thread?.todayLogs ?? [];
  const waterTargetGlasses = plan ? Math.max(1, Math.round(plan.waterTargetLiters / 0.25)) : 12;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-6 items-start">
      {/* Left Column: Schedule, Photo Enforcement Status, Hydration & Reminder Triggers */}
      <div className="space-y-5">
        {doctorPatients && doctorPatients.length > 0 && onSelectPatientId && (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <label className="block text-xs font-medium text-slate-500 mb-1.5">
              Switch Active Patient Thread
            </label>
            <select
              value={activePatientId}
              onChange={(e) => onSelectPatientId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {doctorPatients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} ({p.patientCode})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Today's Photo-Mandatory Meal Tracker */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Today&apos;s Meals (Photo Required)
            </h2>
            <span className="font-mono text-xs text-slate-500">
              {todayLogs.filter((l) => l.status === 'completed_photo_verified').length}/
              {todayLogs.length} Verified
            </span>
          </div>

          {!plan ? (
            <div className="text-xs text-slate-500">
              AI diet plan has not been generated yet.
            </div>
          ) : plan.status !== 'approved' ? (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
              Your AI monthly diet plan is awaiting approval from {thread?.doctorName}. Scheduled
              reminders start automatically upon approval.
            </div>
          ) : (
            <div className="space-y-2.5">
              {todayLogs.map((log) => {
                const isDone = log.status === 'completed_photo_verified';
                const isOverdue = log.status === 'overdue_nudging';
                const isReminder = log.status === 'reminder_sent';
                const isSkipped = log.status === 'skipped';

                return (
                  <button
                    key={log.id}
                    type="button"
                    onClick={() => setSelectedMealLogId(log.id)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      selectedMealLogId === log.id
                        ? 'border-herb bg-herb-wash'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-ink flex items-center gap-2">
                        <span className="ft-time">{log.scheduledTime}</span>
                        <span>{log.slotName}</span>
                      </span>
                      <span
                        className={
                          isDone
                            ? 'pill pill-done'
                            : isOverdue
                              ? 'pill pill-miss'
                              : isReminder
                                ? 'pill pill-wait'
                                : 'pill bg-foam text-ink'
                        }
                      >
                        {isDone
                          ? 'Completed'
                          : isOverdue
                            ? `Photo Due (${log.nudgeCount}x)`
                            : isReminder
                              ? '1-Hr Alert Sent'
                              : isSkipped
                                ? 'Skipped'
                                : 'Scheduled'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1 truncate">{log.plannedTitle}</div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="border-t border-slate-200 pt-3 text-xs text-slate-500 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Meals cannot be manually checked off. Only AI-verified meal photos mark a meal
              Completed; otherwise nudges continue.
            </span>
          </div>
        </div>

        {/* Hydration Tracker */}
        {patient && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Droplets className="w-4 h-4 text-sky-600" />
                Water Intake Today
              </div>
              <span className="font-mono text-xs text-slate-700 tabular-nums">
                {patient.waterGlassesToday} / {waterTargetGlasses} glasses (
                {(patient.waterGlassesToday * 0.25).toFixed(2)}L)
              </span>
            </div>
            <div className="h-2 bg-foam rounded-full overflow-hidden">
              <div
                className="h-full bg-herb"
                style={{
                  width: `${Math.min(100, (patient.waterGlassesToday / waterTargetGlasses) * 100)}%`,
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => sendMessage('Drank 1 Glass Water', 'water_logged')}
              disabled={sendingMsg}
              className="w-full py-2 px-3 bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 text-xs font-medium rounded-lg transition-colors"
            >
              + Log 1 Glass Water (250ml) on WhatsApp
            </button>
          </div>
        )}

        {/* Automated Scheduler & Reminder Tester */}
        {plan?.status === 'approved' && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Clock className="w-4 h-4 text-teal-700" />
              Automated WhatsApp Triggers
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              The server scheduler runs automatically every 30s. Use these triggers to test
              notifications immediately for the selected meal:
            </p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={simulatingEvent}
                onClick={() => handleSimulateReminder('meal_reminder_1hr')}
                className="flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors"
              >
                <Bell className="w-3.5 h-3.5" />
                Fire 1-Hour Pre-Meal Reminder
              </button>
              <button
                type="button"
                disabled={simulatingEvent}
                onClick={() => handleSimulateReminder('water_reminder')}
                className="flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors"
              >
                <Droplets className="w-3.5 h-3.5" />
                Fire Water Hydration Alert
              </button>
              <button
                type="button"
                disabled={simulatingEvent}
                onClick={() => handleSimulateReminder('nudge')}
                className="flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg transition-colors"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                Fire Incomplete Meal Photo Nudge
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right Column: Authentic WhatsApp Business Thread */}
      <div className="bg-white rounded-[28px] shadow-[0_12px_40px_rgba(10,61,102,0.08)] overflow-hidden flex flex-col h-[min(760px,calc(100vh-8rem))]">
        <div className="px-5 py-3.5 flex items-center justify-between gap-4 shrink-0 border-b border-ink/8">
          <div className="min-w-0">
            <div className="ft-kicker">WhatsApp · {thread?.clinicName ?? 'Clinic'}</div>
            <div className="text-sm text-ink truncate mt-0.5">
              {patient ? `${patient.fullName} · ${patient.whatsappNumber}` : 'Loading'}
            </div>
          </div>
          <div className="ft-kicker shrink-0">{patient?.patientCode}</div>
        </div>

        {threadError && (
          <div className="bg-red-50 border-b border-red-200 px-4 py-2 text-xs text-red-700">
            {threadError}
          </div>
        )}

        {/* Chat Feed */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-canvas">
          {loadingThread && !thread ? (
            <div className="py-12 text-center text-xs text-slate-600">
              Loading WhatsApp history…
            </div>
          ) : (
            (thread?.messages ?? []).map((msg) => {
              const isPatient = msg.sender === 'patient';
              return (
                <div
                  key={msg.id}
                  className={`flex ${isPatient ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[82%] rounded-lg px-3.5 py-2.5 text-sm space-y-2 ${
                      isPatient
                        ? 'bg-raised text-ink'
                        : 'bg-paper text-ink border border-ink/8'
                    }`}
                  >
                    {msg.imageUrl && (
                      <img
                        src={msg.imageUrl}
                        alt="Submitted meal proof"
                        className="rounded-lg max-h-56 w-auto object-cover border border-slate-200"
                      />
                    )}
                    <div className="whitespace-pre-wrap leading-relaxed text-[13.5px]">
                      {msg.text}
                    </div>
                    {!isPatient && msg.buttons && msg.buttons.length > 0 && (
                      <div className="flex flex-col gap-1.5 pt-1 border-t border-ink/8">
                        {msg.buttons.map((button) => (
                          <button
                            key={button.id}
                            type="button"
                            disabled={sendingMsg}
                            onClick={() => sendMessage(button.title, undefined, button.id)}
                            className="w-full py-1.5 text-[13px] font-medium text-sky-700 hover:bg-sky-50 rounded-md transition-colors disabled:opacity-50"
                          >
                            {button.title}
                          </button>
                        ))}
                      </div>
                    )}
                    {msg.deliveryError && (
                      <div className="text-[11px] text-red-800 bg-red-50 border border-red-200 rounded-md px-2 py-1">
                        Not delivered on WhatsApp: {msg.deliveryError}
                      </div>
                    )}
                    {msg.deliveryChannel === 'meta_template' && (
                      <div className="text-[10px] text-slate-500">Sent as an approved WhatsApp template</div>
                    )}
                    {msg.deliveryChannel === 'meta_cloud_api' && (
                      <div className="text-[10px] text-slate-500">Sent on WhatsApp</div>
                    )}
                    <div className="flex items-center justify-end gap-1.5 text-[11px] text-slate-500 font-mono">
                      <span>
                        {new Date(msg.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {isPatient && <CheckCheck className="w-3.5 h-3.5 text-sky-600" />}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Patient Interactive Controls: 3 Required Quick Options + Photo Proof Upload */}
        <div className="bg-[#F0F2F5] border-t border-slate-200 p-3.5 space-y-3 shrink-0">
          {/* Required WhatsApp Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={sendingMsg}
              onClick={() =>
                sendMessage(
                  'Meal skip hua hai, abhi next meal ya recovery ke liye kya khana chahiye?',
                  'skip_meal'
                )
              }
              className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              Meal Skip Hua
            </button>
            <button
              type="button"
              disabled={sendingMsg}
              onClick={() =>
                sendMessage(
                  'Aaj cheat day ho gaya, ab balance karne ke liye kya karu?',
                  'cheat_day'
                )
              }
              className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              Cheat Day
            </button>
            <button
              type="button"
              disabled={sendingMsg}
              onClick={() =>
                sendMessage(
                  'Bahar ja rahe hai khane ke liye, restaurant mein diet-safe kya order karu?',
                  'eating_out'
                )
              }
              className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              Bahar Ja Rahe Hai
            </button>
          </div>

          {/* Photo Proof Bar */}
          <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-lg p-2">
            <select
              value={selectedMealLogId}
              onChange={(e) => setSelectedMealLogId(e.target.value)}
              className="text-xs border border-slate-200 rounded px-2 py-1.5 bg-slate-50 text-slate-800 max-w-[180px]"
            >
              {todayLogs.length === 0 ? (
                <option value="">No active meal slot</option>
              ) : (
                todayLogs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.slotName} ({l.scheduledTime})
                  </option>
                ))
              )}
            </select>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingPhoto || todayLogs.length === 0}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {uploadingPhoto ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
              Upload Meal Photo
            </button>

            <div className="flex items-center gap-1.5 flex-wrap">
              {SAMPLE_PHOTOS.map((sp) => (
                <button
                  key={sp.path}
                  type="button"
                  disabled={uploadingPhoto || todayLogs.length === 0}
                  onClick={() => handleSamplePhotoUpload(sp.path, sp.label)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  <Upload className="w-3 h-3" />
                  {sp.label}
                </button>
              ))}
            </div>
          </div>

          {/* Text Message Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(composerText);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              placeholder="Type a WhatsApp message (English or Hinglish)…"
              className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
              type="submit"
              disabled={sendingMsg || !composerText.trim()}
              className="inline-flex items-center justify-center h-10 px-4 bg-herb hover:bg-herb-deep text-white text-sm font-medium rounded-lg disabled:opacity-50"
            >
              {sendingMsg ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
