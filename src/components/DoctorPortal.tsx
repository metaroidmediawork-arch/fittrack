import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  FileBarChart2,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  UserPlus,
  Utensils,
} from 'lucide-react';
import { apiRequest } from '../api.ts';
import { AuthSplit } from './PlatePreview.tsx';
import type {
  DietaryPreference,
  DoctorAccount,
  Gender,
  MealSlot,
  MonthlyPatientReport,
  PackageType,
  PatientRecord,
} from '../types.ts';

interface DoctorPortalProps {
  doctorToken: string | null;
  doctorProfile: DoctorAccount | null;
  prefillDoctorCode?: string;
  onDoctorAuthenticated: (token: string, doctor: DoctorAccount) => void;
  onOpenPatientWhatsApp: (patientId: string, patientToken: string) => void;
}

const PACKAGE_OPTIONS: Array<{ name: PackageType; defaultPrice: number }> = [
  { name: 'Weight Loss 30-Day Intensive', defaultPrice: 3500 },
  { name: 'PCOS & Hormonal Balance Monthly', defaultPrice: 4500 },
  { name: 'Diabetes Remission Monthly', defaultPrice: 5000 },
  { name: 'Lean Muscle & Metabolic Monthly', defaultPrice: 4000 },
  { name: 'Custom Clinical Monthly', defaultPrice: 5500 },
];

export const DoctorPortal: React.FC<DoctorPortalProps> = ({
  doctorToken,
  doctorProfile,
  prefillDoctorCode,
  onDoctorAuthenticated,
  onOpenPatientWhatsApp,
}) => {
  const [loginCode, setLoginCode] = useState(prefillDoctorCode || '');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [activeTab, setActiveTab] = useState<'patients' | 'reports'>('patients');
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [reports, setReports] = useState<MonthlyPatientReport[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [planFilter, setPlanFilter] = useState<'all' | 'pending_approval' | 'approved'>('all');

  // Add patient form
  const [showAddPatient, setShowAddPatient] = useState(false);
  const [fullName, setFullName] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('+91 ');
  const [age, setAge] = useState(32);
  const [gender, setGender] = useState<Gender>('Female');
  const [heightCm, setHeightCm] = useState(163);
  const [currentWeightKg, setCurrentWeightKg] = useState(74);
  const [targetWeightKg, setTargetWeightKg] = useState(64);
  const [packageName, setPackageName] = useState<PackageType>('Weight Loss 30-Day Intensive');
  const [packagePriceInr, setPackagePriceInr] = useState(3500);
  const [dietaryPreference, setDietaryPreference] = useState<DietaryPreference>('Vegetarian');
  const [medicalConditions, setMedicalConditions] = useState('');
  const [requirements, setRequirements] = useState('');
  const [addingPatient, setAddingPatient] = useState(false);
  const [addPatientMessage, setAddPatientMessage] = useState<string | null>(null);
  const [addPatientError, setAddPatientError] = useState<string | null>(null);

  // Plan editor state
  const [editingMeals, setEditingMeals] = useState<MealSlot[] | null>(null);
  const [doctorNotesInput, setDoctorNotesInput] = useState('');
  const [planActionBusy, setPlanActionBusy] = useState(false);
  const [planFeedback, setPlanFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (prefillDoctorCode) {
      setLoginCode(prefillDoctorCode);
    }
  }, [prefillDoctorCode]);

  const fetchDoctorData = async (token: string) => {
    setLoading(true);
    try {
      const [patRes, repRes] = await Promise.all([
        apiRequest<{ patients: PatientRecord[] }>('/api/doctor/patients', { token }),
        apiRequest<{ reports: MonthlyPatientReport[] }>('/api/doctor/reports/monthly', { token }),
      ]);
      setPatients(patRes.patients);
      setReports(repRes.reports);
      if (patRes.patients.length > 0 && !selectedPatientId) {
        setSelectedPatientId(patRes.patients[0].id);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (doctorToken) {
      fetchDoctorData(doctorToken);
    }
  }, [doctorToken]);

  const selectedPatient = patients.find((p) => p.id === selectedPatientId) ?? null;

  useEffect(() => {
    if (selectedPatient?.dietPlan) {
      setEditingMeals(selectedPatient.dietPlan.dailyMeals.map((m) => ({ ...m })));
      setDoctorNotesInput(selectedPatient.dietPlan.doctorNotes ?? '');
    } else {
      setEditingMeals(null);
      setDoctorNotesInput('');
    }
    setPlanFeedback(null);
  }, [selectedPatient?.id, selectedPatient?.dietPlan?.generatedAt, selectedPatient?.dietPlan?.status]);

  const handleDoctorLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoggingIn(true);
    try {
      const res = await apiRequest<{ token: string; doctor: DoctorAccount }>(
        '/api/auth/doctor/login',
        {
          method: 'POST',
          body: { doctorCode: loginCode.trim().toUpperCase(), password: loginPass },
        }
      );
      setLoginPass('');
      onDoctorAuthenticated(res.token, res.doctor);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handlePackageSelect = (pkg: PackageType) => {
    setPackageName(pkg);
    const found = PACKAGE_OPTIONS.find((o) => o.name === pkg);
    if (found) setPackagePriceInr(found.defaultPrice);
  };

  const handleAddPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doctorToken) return;
    setAddPatientError(null);
    setAddPatientMessage(null);
    setAddingPatient(true);
    try {
      const res = await apiRequest<{
        patient: PatientRecord;
        aiError: string | null;
      }>('/api/doctor/patients', {
        method: 'POST',
        token: doctorToken,
        body: {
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
        },
      });
      await fetchDoctorData(doctorToken);
      setSelectedPatientId(res.patient.id);
      setShowAddPatient(false);
      setFullName('');
      setWhatsappNumber('+91 ');
      setMedicalConditions('');
      setRequirements('');
      setAddPatientMessage(
        res.aiError
          ? `Patient added & WhatsApp welcome sent, but AI plan needs retry: ${res.aiError}`
          : `Patient ${res.patient.fullName} added and WhatsApp welcome sent. AI diet plan is being prepared — it will appear here and on your WhatsApp in a minute or two.`
      );
    } catch (err) {
      setAddPatientError(err instanceof Error ? err.message : 'Failed to add patient.');
    } finally {
      setAddingPatient(false);
    }
  };

  const handleRegeneratePlan = async () => {
    if (!doctorToken || !selectedPatient) return;
    setPlanActionBusy(true);
    setPlanFeedback(null);
    try {
      await apiRequest(`/api/doctor/patients/${selectedPatient.id}/regenerate-plan`, {
        method: 'POST',
        token: doctorToken,
      });
      await fetchDoctorData(doctorToken);
      setPlanFeedback('AI regenerated the 30-day monthly diet plan for your review.');
    } catch (err) {
      setPlanFeedback(err instanceof Error ? err.message : 'AI plan generation failed.');
    } finally {
      setPlanActionBusy(false);
    }
  };

  const handleSendTestWhatsApp = async () => {
    if (!doctorToken || !selectedPatient) return;
    setPlanActionBusy(true);
    setPlanFeedback(null);
    try {
      await apiRequest(`/api/doctor/patients/${selectedPatient.id}/whatsapp-test`, { method: 'POST', token: doctorToken });
      setPlanFeedback(`WhatsApp message sent to ${selectedPatient.fullName}.`);
    } catch (err) {
      setPlanFeedback(err instanceof Error ? err.message : 'WhatsApp send failed.');
    } finally {
      setPlanActionBusy(false);
    }
  };

  const handleEditPatient = async () => {
    if (!doctorToken || !selectedPatient) return;
    const fullName = window.prompt('Patient ka naam', selectedPatient.fullName);
    if (fullName === null) return;
    const whatsappNumber = window.prompt('WhatsApp number', selectedPatient.whatsappNumber);
    if (whatsappNumber === null) return;
    setPlanActionBusy(true);
    setPlanFeedback(null);
    try {
      await apiRequest(`/api/doctor/patients/${selectedPatient.id}`, {
        method: 'PATCH',
        token: doctorToken,
        body: { fullName, whatsappNumber },
      });
      await fetchDoctorData(doctorToken);
      setPlanFeedback('Patient details updated.');
    } catch (err) {
      setPlanFeedback(err instanceof Error ? err.message : 'Patient update failed.');
    } finally {
      setPlanActionBusy(false);
    }
  };

  const handleDeletePatient = async () => {
    if (!doctorToken || !selectedPatient) return;
    if (!window.confirm(`${selectedPatient.fullName} (${selectedPatient.patientCode}) ko hamesha ke liye delete karna hai?`)) return;
    setPlanActionBusy(true);
    try {
      await apiRequest(`/api/doctor/patients/${selectedPatient.id}`, { method: 'DELETE', token: doctorToken });
      setSelectedPatientId(null);
      await fetchDoctorData(doctorToken);
    } catch (err) {
      setPlanFeedback(err instanceof Error ? err.message : 'Patient delete failed.');
    } finally {
      setPlanActionBusy(false);
    }
  };

  const handleSaveEdits = async () => {
    if (!doctorToken || !selectedPatient || !editingMeals) return;
    setPlanActionBusy(true);
    setPlanFeedback(null);
    try {
      await apiRequest(`/api/doctor/patients/${selectedPatient.id}/plan`, {
        method: 'PUT',
        token: doctorToken,
        body: {
          dailyMeals: editingMeals,
          doctorNotes: doctorNotesInput,
        },
      });
      await fetchDoctorData(doctorToken);
      setPlanFeedback('Saved meal schedule edits.');
    } catch (err) {
      setPlanFeedback(err instanceof Error ? err.message : 'Failed to save edits.');
    } finally {
      setPlanActionBusy(false);
    }
  };

  const handleApprovePlan = async () => {
    if (!doctorToken || !selectedPatient) return;
    setPlanActionBusy(true);
    setPlanFeedback(null);
    try {
      if (editingMeals) {
        await apiRequest(`/api/doctor/patients/${selectedPatient.id}/plan`, {
          method: 'PUT',
          token: doctorToken,
          body: { dailyMeals: editingMeals, doctorNotes: doctorNotesInput },
        });
      }
      await apiRequest(`/api/doctor/patients/${selectedPatient.id}/approve-plan`, {
        method: 'POST',
        token: doctorToken,
        body: { doctorNotes: doctorNotesInput },
      });
      await fetchDoctorData(doctorToken);
      setPlanFeedback(
        'Monthly diet plan approved! WhatsApp schedule & 1-hour pre-meal reminders are now active.'
      );
    } catch (err) {
      setPlanFeedback(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setPlanActionBusy(false);
    }
  };

  const handleLaunchWhatsApp = async (patientId: string) => {
    if (!doctorToken) return;
    const res = await apiRequest<{ token: string; patientId: string }>(
      `/api/doctor/patients/${patientId}/patient-token`,
      { method: 'POST', token: doctorToken }
    );
    onOpenPatientWhatsApp(res.patientId, res.token);
  };

  const handleExportMonthlyCsv = () => {
    const headers = [
      'Patient Code',
      'Patient Name',
      'Monthly Package',
      'Package Fee INR',
      'Plan Status',
      'Photo Verified Meals',
      'Total Tracked Meals',
      'Adherence %',
      'Nudges Sent',
      'Skip Events',
      'Cheat Days',
      'Eating Out Events',
    ];
    const rows = reports.map((r) => [
      r.patientCode,
      `"${r.patientName.replace(/"/g, '""')}"`,
      `"${r.packageName}"`,
      r.packagePriceInr,
      r.planStatus,
      r.photoVerifiedMeals,
      r.totalTrackedMeals,
      r.adherencePercent,
      r.totalNudgesSent,
      r.skipEventCount,
      r.cheatDayCount,
      r.eatingOutCount,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fittrack-monthly-report-${doctorProfile?.doctorCode ?? 'clinic'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!doctorToken || !doctorProfile) {
    return (
      <AuthSplit
        kicker="Dietician"
        title="Sign in"
        titleId="doctor-sign-in"
        lede="Use the dietician id and password from Grok Admin."
      >
        <form onSubmit={handleDoctorLogin} className="space-y-4" aria-labelledby="doctor-sign-in">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="doctor-code" className="text-[13px] text-ink-soft">
              Dietician id
            </label>
            <input
              id="doctor-code"
              name="doctorCode"
              type="text"
              autoComplete="username"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              value={loginCode}
              onChange={(e) => setLoginCode(e.target.value.toUpperCase())}
              placeholder="DR-PRIYA01"
              className="h-10 w-full px-3 text-sm font-mono border border-ink/15 rounded-lg bg-paper"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="doctor-password" className="text-[13px] text-ink-soft">
              Password
            </label>
            <input
              id="doctor-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={loginPass}
              onChange={(e) => setLoginPass(e.target.value)}
              className="h-10 w-full px-3 text-sm border border-ink/15 rounded-lg bg-paper"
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

  const filteredPatients = patients.filter((p) => {
    const matchesSearch =
      !searchQuery.trim() ||
      p.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.patientCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.whatsappNumber.includes(searchQuery);
    const matchesPlan =
      planFilter === 'all' ||
      (planFilter === 'pending_approval' && p.dietPlan?.status === 'pending_approval') ||
      (planFilter === 'approved' && p.dietPlan?.status === 'approved');
    return matchesSearch && matchesPlan;
  });

  const pendingApprovalsCount = patients.filter(
    (p) => p.dietPlan?.status === 'pending_approval'
  ).length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] gap-6 items-start">
      {/* Sidebar */}
      <aside className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
            <img
              src="/src/assets/images/avatar_doctor_profile_1796467662583.jpg"
              alt={doctorProfile.doctorName}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 truncate">
              {doctorProfile.doctorName}
            </div>
            <div className="text-xs text-slate-500 truncate">{doctorProfile.clinicName}</div>
            <div className="text-xs font-mono text-teal-700 mt-0.5">{doctorProfile.doctorCode}</div>
          </div>
        </div>

        <nav className="space-y-1 border-t border-slate-200 pt-4">
          <button
            onClick={() => setActiveTab('patients')}
            className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
              activeTab === 'patients'
                ? 'bg-raised text-ink'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-2">
              <ClipboardList className="w-4 h-4" />
              Patients & Diet Plans
            </span>
            {pendingApprovalsCount > 0 && (
              <span className="font-mono text-xs text-amber-700">{pendingApprovalsCount}</span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('reports')}
            className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
              activeTab === 'reports'
                ? 'bg-raised text-ink'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-2">
              <FileBarChart2 className="w-4 h-4" />
              Monthly Reports
            </span>
            <span className="font-mono text-xs text-slate-500">{patients.length}</span>
          </button>
        </nav>

        <div className="border-t border-slate-200 pt-4">
          <button
            onClick={() => {
              setActiveTab('patients');
              setShowAddPatient(true);
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            Add Patient & Package
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="space-y-6 min-w-0">
        {addPatientMessage && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-emerald-900 flex items-center justify-between gap-3">
            <span>{addPatientMessage}</span>
            <button
              onClick={() => setAddPatientMessage(null)}
              className="text-xs font-medium text-emerald-800 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'patients' ? (
          <>
            {/* Add Patient Form */}
            {showAddPatient && (
              <form
                onSubmit={handleAddPatient}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Add New Patient & Select Monthly Package
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Adding a patient sends a WhatsApp Nutriz connection message and
                      auto-generates an AI 30-day diet plan for your approval.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Patient Full Name *
                    </label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g., Ananya Verma"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      WhatsApp Phone Number *
                    </label>
                    <input
                      type="text"
                      value={whatsappNumber}
                      onChange={(e) => setWhatsappNumber(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Monthly Package *
                    </label>
                    <select
                      value={packageName}
                      onChange={(e) => handlePackageSelect(e.target.value as PackageType)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      {PACKAGE_OPTIONS.map((opt) => (
                        <option key={opt.name} value={opt.name}>
                          {opt.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Monthly Fee (₹)
                    </label>
                    <input
                      type="number"
                      value={packagePriceInr}
                      onChange={(e) => setPackagePriceInr(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Dietary Preference
                    </label>
                    <select
                      value={dietaryPreference}
                      onChange={(e) => setDietaryPreference(e.target.value as DietaryPreference)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Vegetarian">Vegetarian</option>
                      <option value="Eggetarian">Eggetarian</option>
                      <option value="Non-Vegetarian">Non-Vegetarian</option>
                      <option value="Vegan">Vegan</option>
                      <option value="Jain">Jain</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Age</label>
                      <input
                        type="number"
                        value={age}
                        onChange={(e) => setAge(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Gender</label>
                      <select
                        value={gender}
                        onChange={(e) => setGender(e.target.value as Gender)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="Female">Female</option>
                        <option value="Male">Male</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Height (cm)
                    </label>
                    <input
                      type="number"
                      value={heightCm}
                      onChange={(e) => setHeightCm(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Current Weight (kg)
                    </label>
                    <input
                      type="number"
                      value={currentWeightKg}
                      onChange={(e) => setCurrentWeightKg(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Target Weight (kg)
                    </label>
                    <input
                      type="number"
                      value={targetWeightKg}
                      onChange={(e) => setTargetWeightKg(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Medical Conditions / Allergies
                      </label>
                      <input
                        type="text"
                        value={medicalConditions}
                        onChange={(e) => setMedicalConditions(e.target.value)}
                        placeholder="e.g., PCOS, mild insulin resistance, lactose intolerant"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Patient Lifestyle & Diet Requirements
                      </label>
                      <input
                        type="text"
                        value={requirements}
                        onChange={(e) => setRequirements(e.target.value)}
                        placeholder="e.g., Office 10am-7pm, prefers South/North Indian tiffin lunch, no late dinner"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                {addPatientError && (
                  <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {addPatientError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddPatient(false)}
                    className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={addingPatient}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-60"
                  >
                    {addingPatient ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Connecting WhatsApp & Generating AI Diet…
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" />
                        Add Patient & Auto-Generate AI Plan
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* Patient Picker + Selected Patient Diet Approval Workspace */}
            <div className="flex flex-col gap-6">
              {/* Patient List Column */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search patients…"
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'pending_approval', label: 'Pending' },
                    { id: 'approved', label: 'Active' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setPlanFilter(tab.id as typeof planFilter)}
                      className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        planFilter === tab.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {loading ? (
                  <div className="py-8 text-center text-xs text-slate-500">Loading patients…</div>
                ) : filteredPatients.length === 0 ? (
                  <div className="py-8 text-center space-y-2">
                    <div className="text-sm font-medium text-slate-800">No patients found</div>
                    <p className="text-xs text-slate-500">
                      Click “Add Patient & Package” to onboard your first patient.
                    </p>
                  </div>
                ) : (
                  <div className="shelf">
                    {filteredPatients.map((p) => {
                      const isSelected = p.id === selectedPatient?.id;
                      const statusLabel =
                        p.dietPlan?.status === 'approved'
                          ? 'Active Monthly'
                          : p.dietPlan?.status === 'pending_approval'
                            ? 'Needs Approval'
                            : 'Plan Missing';
                      const statusTone =
                        p.dietPlan?.status === 'approved'
                          ? 'pill pill-done'
                          : p.dietPlan?.status === 'pending_approval'
                            ? 'pill pill-wait'
                            : 'pill pill-miss';

                      return (
                        <button
                          key={p.id}
                          onClick={() => setSelectedPatientId(p.id)}
                          className={`w-[250px] shrink-0 text-left p-4 rounded-[22px] ${
                            isSelected ? 'bg-lake' : 'bg-foam hover:bg-mint'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {p.fullName}
                            </span>
                            <span className="font-mono text-xs text-slate-500 shrink-0">
                              {p.patientCode}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            {p.packageName}
                          </div>
                          <div className="flex items-center justify-between mt-1.5 text-xs">
                            <span className={statusTone}>{statusLabel}</span>
                            <span className="font-mono text-slate-500">
                              ₹{p.packagePriceInr.toLocaleString('en-IN')}/mo
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Selected Patient Plan & Approval Column */}
              {selectedPatient ? (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
                  {/* Patient Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 pb-5">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h2 className="text-xl font-semibold text-slate-900">
                          {selectedPatient.fullName}
                        </h2>
                        <span className="font-mono text-xs text-slate-500">
                          {selectedPatient.patientCode}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                        <span>WhatsApp: {selectedPatient.whatsappNumber}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {selectedPatient.age}y {selectedPatient.gender}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {selectedPatient.currentWeightKg}kg → {selectedPatient.targetWeightKg}kg
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{selectedPatient.dietaryPreference}</span>
                      </div>
                      <div className="text-xs text-slate-600 pt-1">
                        Package: <strong>{selectedPatient.packageName}</strong> (₹
                        {selectedPatient.packagePriceInr.toLocaleString('en-IN')}/month)
                        {selectedPatient.medicalConditions && (
                          <> · Conditions: {selectedPatient.medicalConditions}</>
                        )}
                      </div>
                      <div className="text-xs text-teal-800 font-mono pt-1">
                        Patient Panel Login — Code: <strong>{selectedPatient.patientCode}</strong> ·
                        Last 4 Digits:{' '}
                        <strong>
                          {selectedPatient.whatsappNumber.replace(/[^\d]/g, '').slice(-4)}
                        </strong>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleLaunchWhatsApp(selectedPatient.id)}
                        className="inline-flex items-center gap-1.5 h-10 px-4 bg-herb hover:bg-herb-deep text-white text-sm font-medium rounded-full whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Open Patient WhatsApp
                        <ExternalLink className="w-3 h-3" />
                      </button>
                      <button
                        onClick={handleSendTestWhatsApp}
                        disabled={planActionBusy}
                        className="inline-flex items-center h-10 px-4 border border-teal-600 text-teal-800 hover:bg-teal-50 text-sm font-medium rounded-full whitespace-nowrap disabled:opacity-60"
                      >
                        Send WhatsApp
                      </button>
                      <button
                        onClick={handleEditPatient}
                        disabled={planActionBusy}
                        className="inline-flex items-center h-10 px-4 border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-medium rounded-full whitespace-nowrap disabled:opacity-60"
                      >
                        Edit patient
                      </button>
                      <button
                        onClick={handleDeletePatient}
                        disabled={planActionBusy}
                        className="inline-flex items-center h-10 px-4 border border-red-300 text-red-700 hover:bg-red-50 text-sm font-medium rounded-full whitespace-nowrap disabled:opacity-60"
                      >
                        Delete patient
                      </button>
                    </div>
                  </div>

                  {planFeedback && (
                    <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-3.5 py-2.5">
                      {planFeedback}
                    </div>
                  )}

                  {!selectedPatient.dietPlan ? (
                    <div className="py-10 text-center space-y-3 border border-dashed border-slate-300 rounded-xl">
                      <Utensils className="w-8 h-8 text-slate-400 mx-auto" />
                      <div className="text-sm font-medium text-slate-900">
                        AI Monthly Diet Plan Not Generated Yet
                      </div>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        Generate a personalized 30-day meal and hydration schedule based on{' '}
                        {selectedPatient.fullName}&apos;s requirements.
                      </p>
                      <button
                        onClick={handleRegeneratePlan}
                        disabled={planActionBusy}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg"
                      >
                        {planActionBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        Generate AI Monthly Plan
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Approval Status Bar */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                            {selectedPatient.dietPlan.status === 'approved' ? (
                              <>
                                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                                <span>Approved & Active (30-Day Monthly Plan)</span>
                              </>
                            ) : (
                              <>
                                <AlertCircle className="w-4 h-4 text-amber-600" />
                                <span>Pending Dietician Approval</span>
                              </>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            Cycle: {selectedPatient.dietPlan.cycleStartDate} to{' '}
                            {selectedPatient.dietPlan.cycleEndDate} ·{' '}
                            {selectedPatient.dietPlan.dailyCaloriesTarget} kcal/day · Water{' '}
                            {selectedPatient.dietPlan.waterTargetLiters}L/day
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <button
                            onClick={handleRegeneratePlan}
                            disabled={planActionBusy}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Regenerate AI
                          </button>
                          <button
                            onClick={handleSaveEdits}
                            disabled={planActionBusy}
                            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                          >
                            Save Edits
                          </button>
                          {selectedPatient.dietPlan.status !== 'approved' && (
                            <button
                              onClick={handleApprovePlan}
                              disabled={planActionBusy}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
                            >
                              {planActionBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              Approve & Activate Monthly Plan
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Clinical Summary & Macros */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
                        <div className="p-3 border border-slate-200 rounded-lg">
                          <div className="text-xs text-slate-500">Daily Energy</div>
                          <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                            {selectedPatient.dietPlan.dailyCaloriesTarget} kcal
                          </div>
                        </div>
                        <div className="p-3 border border-slate-200 rounded-lg">
                          <div className="text-xs text-slate-500">Protein Target</div>
                          <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                            {selectedPatient.dietPlan.proteinTargetGrams} g
                          </div>
                        </div>
                        <div className="p-3 border border-slate-200 rounded-lg">
                          <div className="text-xs text-slate-500">Carbs / Fat</div>
                          <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                            {selectedPatient.dietPlan.carbsTargetGrams}g /{' '}
                            {selectedPatient.dietPlan.fatTargetGrams}g
                          </div>
                        </div>
                        <div className="p-3 border border-slate-200 rounded-lg">
                          <div className="text-xs text-slate-500">Water Goal</div>
                          <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                            {selectedPatient.dietPlan.waterTargetLiters} L/day
                          </div>
                        </div>
                      </div>

                      <p className="text-sm text-slate-600 leading-relaxed">
                        {selectedPatient.dietPlan.clinicalSummary}
                      </p>

                      {/* Editable Meal Schedule Table */}
                      <div>
                        <h3 className="text-sm text-ink mb-3">
                          Daily meals, reminded one hour before
                        </h3>
                        <div className="border border-slate-200 rounded-lg overflow-x-auto">
                          <table className="w-full text-left border-collapse text-sm">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                                <th className="py-2.5 px-3">Slot</th>
                                <th className="py-2.5 px-3">Time</th>
                                <th className="py-2.5 px-3">Meal & Items</th>
                                <th className="py-2.5 px-3 text-right">kcal</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {(editingMeals ?? selectedPatient.dietPlan.dailyMeals).map(
                                (slot, idx) => (
                                  <tr key={slot.id} className="align-top">
                                    <td className="py-3 px-3 font-medium text-slate-900 whitespace-nowrap">
                                      {slot.slotName}
                                    </td>
                                    <td className="py-3 px-3">
                                      <input
                                        type="text"
                                        value={slot.scheduledTime}
                                        onChange={(e) => {
                                          if (!editingMeals) return;
                                          const copy = [...editingMeals];
                                          copy[idx] = { ...copy[idx], scheduledTime: e.target.value };
                                          setEditingMeals(copy);
                                        }}
                                        className="w-16 px-2 py-1 text-xs font-mono border border-slate-200 rounded"
                                      />
                                    </td>
                                    <td className="py-3 px-3 space-y-1">
                                      <input
                                        type="text"
                                        value={slot.title}
                                        onChange={(e) => {
                                          if (!editingMeals) return;
                                          const copy = [...editingMeals];
                                          copy[idx] = { ...copy[idx], title: e.target.value };
                                          setEditingMeals(copy);
                                        }}
                                        className="w-full px-2 py-1 text-sm font-medium border border-slate-200 rounded"
                                      />
                                      <div className="text-xs text-slate-500">
                                        {slot.items.join(' · ')} ({slot.portionNote})
                                      </div>
                                    </td>
                                    <td className="py-3 px-3 text-right font-mono tabular-nums">
                                      <input
                                        type="number"
                                        value={slot.calories}
                                        onChange={(e) => {
                                          if (!editingMeals) return;
                                          const copy = [...editingMeals];
                                          copy[idx] = {
                                            ...copy[idx],
                                            calories: Number(e.target.value),
                                          };
                                          setEditingMeals(copy);
                                        }}
                                        className="w-16 px-2 py-1 text-xs font-mono text-right border border-slate-200 rounded"
                                      />
                                    </td>
                                  </tr>
                                )
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* 4-Week Monthly Rotation + Dietician Notes */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="border border-slate-200 rounded-lg p-4 space-y-2.5">
                          <h4 className="text-xs font-semibold text-slate-900">
                            4-Week Monthly Progression
                          </h4>
                          <div className="space-y-2">
                            {selectedPatient.dietPlan.weeklyRotations.map((w) => (
                              <div key={w.weekNumber} className="text-xs">
                                <span className="font-semibold text-slate-800">
                                  Week {w.weekNumber} — {w.theme}:
                                </span>{' '}
                                <span className="text-slate-600">{w.swapNotes}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="border border-slate-200 rounded-lg p-4 space-y-2.5">
                          <label className="block text-xs font-semibold text-slate-900">
                            Dietician Clinical Notes (Included on Plan)
                          </label>
                          <textarea
                            rows={4}
                            value={doctorNotesInput}
                            onChange={(e) => setDoctorNotesInput(e.target.value)}
                            placeholder="Add custom doctor notes, supplement timings, or fasting instructions…"
                            className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
                  Select a patient on the left or add a new patient to review their AI diet plan.
                </div>
              )}
            </div>
          </>
        ) : (
          /* Monthly Adherence & Photo-Verification Report */
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">
                  Monthly Diet Adherence & Meal Photo Report
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Meals count as Completed only when verified with a patient meal photo.
                </p>
              </div>
              <button
                onClick={handleExportMonthlyCsv}
                disabled={reports.length === 0}
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap self-start"
              >
                <Download className="w-3.5 h-3.5" />
                Export Monthly CSV
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {reports.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No patient monthly reports yet. Add a patient and approve their plan to track
                  photo-verified adherence.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                        <th className="py-3 px-4">Patient</th>
                        <th className="py-3 px-4">Monthly Package</th>
                        <th className="py-3 px-4">30-Day Cycle</th>
                        <th className="py-3 px-4 text-right">Photo Verified</th>
                        <th className="py-3 px-4 text-right">Adherence</th>
                        <th className="py-3 px-4 text-right">Nudges</th>
                        <th className="py-3 px-4 text-right">Skip / Cheat / Out</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {reports.map((r) => (
                        <tr
                          key={r.patientId}
                          onClick={() => setSelectedPatientId(r.patientId)}
                          className={`cursor-pointer transition-colors ${
                            selectedPatientId === r.patientId
                              ? 'bg-teal-50/70'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{r.patientName}</div>
                            <div className="text-xs font-mono text-slate-500">{r.patientCode}</div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700">
                            {r.packageName} · ₹{r.packagePriceInr.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-4 text-xs font-mono text-slate-600 whitespace-nowrap">
                            {r.cycleStartDate} → {r.cycleEndDate}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            {r.photoVerifiedMeals} / {r.totalTrackedMeals}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                            <span
                              className={
                                r.adherencePercent >= 75
                                  ? 'text-emerald-700'
                                  : r.adherencePercent >= 40
                                    ? 'text-amber-700'
                                    : 'text-red-700'
                              }
                            >
                              {r.adherencePercent}%
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {r.totalNudgesSent}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                            {r.skipEventCount} / {r.cheatDayCount} / {r.eatingOutCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Selected Patient Meal Photo Proofs & WhatsApp Incident Audit */}
            {selectedPatient && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Meal Photo Verification Log — {selectedPatient.fullName}
                    </h3>
                    <button
                      onClick={() => handleLaunchWhatsApp(selectedPatient.id)}
                      className="text-xs font-medium text-teal-700 hover:underline"
                    >
                      Open WhatsApp Thread
                    </button>
                  </div>
                  {selectedPatient.mealLogs.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No scheduled meal logs yet (plan awaiting approval).
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {selectedPatient.mealLogs.map((log) => (
                        <div
                          key={log.id}
                          className="border border-slate-200 rounded-lg p-3 flex items-start gap-3"
                        >
                          {log.photoDataUrl ? (
                            <img
                              src={log.photoDataUrl}
                              alt={log.slotName}
                              className="w-16 h-16 rounded-md object-cover border border-slate-200 shrink-0"
                            />
                          ) : (
                            <div className="w-16 h-16 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-[11px] text-slate-400 text-center p-1 shrink-0">
                              No Photo
                            </div>
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900">
                                {log.slotName} ({log.scheduledTime})
                              </span>
                              <span
                                className={`text-xs font-medium ${
                                  log.status === 'completed_photo_verified'
                                    ? 'text-emerald-700'
                                    : log.status === 'skipped'
                                      ? 'text-slate-500'
                                      : log.status === 'overdue_nudging'
                                        ? 'text-red-700'
                                        : 'text-amber-700'
                                }`}
                              >
                                {log.status === 'completed_photo_verified'
                                  ? 'Completed (Photo Verified)'
                                  : log.status === 'overdue_nudging'
                                    ? `Overdue · Nudges: ${log.nudgeCount}`
                                    : log.status === 'reminder_sent'
                                      ? '1-Hr Reminder Sent'
                                      : log.status === 'skipped'
                                        ? 'Skipped'
                                        : 'Scheduled'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-600">{log.plannedTitle}</div>
                            {log.aiPhotoVerdict && (
                              <div className="text-xs text-emerald-800 bg-emerald-50 rounded px-2 py-1">
                                AI Verdict: {log.aiPhotoVerdict}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <h3 className="text-sm font-semibold text-slate-900">
                    WhatsApp Special Events (Skip Meal, Cheat Day, Eating Out, Hydration)
                  </h3>
                  {selectedPatient.specialEvents.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No skip-meal, cheat-day, or eating-out incidents logged yet.
                    </p>
                  ) : (
                    <div className="space-y-2.5 max-h-96 overflow-y-auto">
                      {[...selectedPatient.specialEvents].reverse().map((ev) => (
                        <div key={ev.id} className="border border-slate-200 rounded-lg p-3 text-xs space-y-1">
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
                          <div className="text-slate-600">Patient: {ev.patientNote}</div>
                          <div className="text-teal-800">AI Guidance: {ev.aiGuidance}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
