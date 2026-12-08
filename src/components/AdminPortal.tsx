import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  KeyRound,
  Link2,
  Plus,
  Search,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../api.ts';
import { AuthSplit } from './PlatePreview.tsx';
import type { DoctorAccount, LicenseTier } from '../types.ts';

interface DoctorWithCounts extends DoctorAccount {
  patientCount: number;
  activePlansCount: number;
}

interface AdminOverview {
  doctors: DoctorWithCounts[];
  stats: {
    totalClinics: number;
    activeClinics: number;
    totalPatients: number;
    softwareMrrInr: number;
  };
}

interface AdminPortalProps {
  adminToken: string | null;
  onAdminAuthenticated: (token: string) => void;
  onSwitchToDoctorLogin: (prefillDoctorCode?: string) => void;
}

const TIER_PRICING: Record<LicenseTier, number> = {
  'Clinic Starter': 4999,
  'Multi-Practitioner': 9999,
  Enterprise: 19999,
};

export const AdminPortal: React.FC<AdminPortalProps> = ({
  adminToken,
  onAdminAuthenticated,
  onSwitchToDoctorLogin,
}) => {
  const [authMode, setAuthMode] = useState<'loading' | 'claim_required' | 'claimed' | 'env_configured'>('loading');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');

  // Create clinic/doctor form
  const [showAddForm, setShowAddForm] = useState(false);
  const [clinicName, setClinicName] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [specialty, setSpecialty] = useState('Clinical Nutrition & Metabolic Health');
  const [city, setCity] = useState('Mumbai');
  const [phone, setPhone] = useState('');
  const [licenseTier, setLicenseTier] = useState<LicenseTier>('Clinic Starter');
  const [monthlyFeeInr, setMonthlyFeeInr] = useState(4999);
  const [doctorCode, setDoctorCode] = useState('');
  const [doctorPassword, setDoctorPassword] = useState('');
  const [creatingDoctor, setCreatingDoctor] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [lastIssuedCredentials, setLastIssuedCredentials] = useState<{
    clinicName: string;
    doctorName: string;
    doctorCode: string;
    password: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Reset password modal state
  const [resetTarget, setResetTarget] = useState<DoctorWithCounts | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');

  // Grok Bot WhatsApp Integration config
  const [hasBotKey, setHasBotKey] = useState(false);
  const [issuedBotKey, setIssuedBotKey] = useState<string | null>(null);
  const [grokBotWebhookUrl, setGrokBotWebhookUrl] = useState('');
  const [botConfigMsg, setBotConfigMsg] = useState<string | null>(null);
  const [botConfigBusy, setBotConfigBusy] = useState(false);
  const [whatsAppStatus, setWhatsAppStatus] = useState<{
    metaConfigured: boolean;
    appTimeZone: string;
    templateLanguage: string;
    templates: {
      welcome: string;
      mealReminder: string;
      nudge: string;
      water: string;
    };
    recentDeliveryIssues: Array<{
      id: string;
      patientName: string;
      patientCode: string;
      whatsappNumber: string;
      category: string;
      timestamp: string;
      deliveryError?: string;
      textPreview: string;
    }>;
  } | null>(null);

  useEffect(() => {
    if (!adminToken) {
      apiRequest<{ mode: 'claim_required' | 'claimed' | 'env_configured' }>('/api/auth/admin/status')
        .then((res) => setAuthMode(res.mode))
        .catch(() => setAuthMode('claimed'));
    }
  }, [adminToken]);

  const loadOverview = async (token: string) => {
    setLoadingData(true);
    setDataError(null);
    try {
      const [data, botCfg] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview', { token }),
        apiRequest<{
          hasBotKey: boolean;
          grokBotWebhookUrl: string;
          metaConfigured: boolean;
          appTimeZone: string;
          templateLanguage: string;
          templates: {
            welcome: string;
            mealReminder: string;
            nudge: string;
            water: string;
          };
          recentDeliveryIssues: Array<{
            id: string;
            patientName: string;
            patientCode: string;
            whatsappNumber: string;
            category: string;
            timestamp: string;
            deliveryError?: string;
            textPreview: string;
          }>;
        }>('/api/admin/bot-config', {
          token,
        }),
      ]);
      setOverview(data);
      setHasBotKey(botCfg.hasBotKey);
      setGrokBotWebhookUrl(botCfg.grokBotWebhookUrl);
      setWhatsAppStatus({
        metaConfigured: botCfg.metaConfigured,
        appTimeZone: botCfg.appTimeZone,
        templateLanguage: botCfg.templateLanguage,
        templates: botCfg.templates,
        recentDeliveryIssues: botCfg.recentDeliveryIssues ?? [],
      });
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Unable to load Grok Admin overview.');
    } finally {
      setLoadingData(false);
    }
  };

  useEffect(() => {
    if (adminToken) {
      loadOverview(adminToken);
    }
  }, [adminToken]);

  const handleRotateBotKey = async () => {
    if (!adminToken) return;
    setBotConfigBusy(true);
    setBotConfigMsg(null);
    try {
      const res = await apiRequest<{ botKey: string }>('/api/admin/bot-config/rotate-key', {
        method: 'POST',
        token: adminToken,
      });
      setIssuedBotKey(res.botKey);
      setHasBotKey(true);
      setBotConfigMsg('New Grok Bot key generated. Copy the webhook link below for your bot.');
    } catch (err) {
      setBotConfigMsg(err instanceof Error ? err.message : 'Could not generate bot key.');
    } finally {
      setBotConfigBusy(false);
    }
  };

  const handleSaveBotWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setBotConfigBusy(true);
    setBotConfigMsg(null);
    try {
      const res = await apiRequest<{ grokBotWebhookUrl: string }>('/api/admin/bot-config', {
        method: 'POST',
        token: adminToken,
        body: { grokBotWebhookUrl },
      });
      setGrokBotWebhookUrl(res.grokBotWebhookUrl);
      setBotConfigMsg(
        res.grokBotWebhookUrl
          ? 'Saved Grok Bot outbound callback URL.'
          : 'Cleared outbound callback URL.'
      );
    } catch (err) {
      setBotConfigMsg(err instanceof Error ? err.message : 'Failed to save webhook URL.');
    } finally {
      setBotConfigBusy(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (passcodeInput.trim().length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }
    if (passcodeInput !== confirmPasscode) {
      setAuthError('Passwords do not match.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/auth/admin/claim', {
        method: 'POST',
        body: { passcode: passcodeInput.trim() },
      });
      setPasscodeInput('');
      setConfirmPasscode('');
      onAdminAuthenticated(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/auth/admin/login', {
        method: 'POST',
        body: { passcode: passcodeInput.trim() },
      });
      setPasscodeInput('');
      onAdminAuthenticated(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid admin passcode.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleTierChange = (tier: LicenseTier) => {
    setLicenseTier(tier);
    setMonthlyFeeInr(TIER_PRICING[tier]);
  };

  const handleCreateDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setCreateError(null);
    setCreatingDoctor(true);
    try {
      const cleanCode = doctorCode.trim().toUpperCase();
      const res = await apiRequest<{ doctor: DoctorAccount }>('/api/admin/doctors', {
        method: 'POST',
        token: adminToken,
        body: {
          clinicName,
          doctorName,
          specialty,
          city,
          phone,
          licenseTier,
          monthlyFeeInr,
          doctorCode: cleanCode,
          password: doctorPassword,
        },
      });
      setLastIssuedCredentials({
        clinicName: res.doctor.clinicName,
        doctorName: res.doctor.doctorName,
        doctorCode: res.doctor.doctorCode,
        password: doctorPassword,
      });
      setClinicName('');
      setDoctorName('');
      setPhone('');
      setDoctorCode('');
      setDoctorPassword('');
      setShowAddForm(false);
      await loadOverview(adminToken);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create clinic account.');
    } finally {
      setCreatingDoctor(false);
    }
  };

  const handleToggleStatus = async (doc: DoctorWithCounts) => {
    if (!adminToken) return;
    const nextStatus = doc.status === 'active' ? 'suspended' : 'active';
    await apiRequest(`/api/admin/doctors/${doc.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: nextStatus },
    });
    await loadOverview(adminToken);
  };

  const [welcomeSending, setWelcomeSending] = useState<string | null>(null);
  const [welcomeNotice, setWelcomeNotice] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  const handleSendDoctorWelcome = async (doc: DoctorWithCounts) => {
    if (!adminToken) return;
    setWelcomeSending(doc.id);
    setWelcomeNotice(null);
    try {
      await apiRequest(`/api/admin/doctors/${doc.id}/whatsapp-welcome`, {
        method: 'POST',
        token: adminToken,
      });
      setWelcomeNotice({ id: doc.id, ok: true, text: 'Welcome sent on WhatsApp' });
      await loadOverview(adminToken);
    } catch (err) {
      setWelcomeNotice({
        id: doc.id,
        ok: false,
        text: err instanceof Error ? err.message : 'WhatsApp welcome failed',
      });
    } finally {
      setWelcomeSending(null);
    }
  };

  const [testSending, setTestSending] = useState(false);
  const [testNotice, setTestNotice] = useState<string | null>(null);

  const handleSendTestToAllPatients = async () => {
    if (!adminToken) return;
    if (!window.confirm('Saare patients ko WhatsApp test (welcome) message bhejna hai?')) return;
    setTestSending(true);
    setTestNotice(null);
    try {
      const res = await apiRequest<{ total: number; sent: number; failed: Array<{ patientCode: string; error: string }> }>(
        '/api/admin/patients/whatsapp-test',
        { method: 'POST', token: adminToken }
      );
      const failText = res.failed.length
        ? ` | Failed: ${res.failed.map((f) => `${f.patientCode} (${f.error.slice(0, 80)})`).join(', ')}`
        : '';
      setTestNotice(`Sent ${res.sent} of ${res.total}${failText}`);
    } catch (err) {
      setTestNotice(err instanceof Error ? err.message : 'Test message failed');
    } finally {
      setTestSending(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || !resetTarget) return;
    await apiRequest(`/api/admin/doctors/${resetTarget.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { newPassword: newPasswordInput.trim() },
    });
    setLastIssuedCredentials({
      clinicName: resetTarget.clinicName,
      doctorName: resetTarget.doctorName,
      doctorCode: resetTarget.doctorCode,
      password: newPasswordInput.trim(),
    });
    setResetTarget(null);
    setNewPasswordInput('');
  };

  const handleCopyCredentials = (text: string, id: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  if (!adminToken) {
    return (
      <AuthSplit
        kicker="Grok Admin"
        title={authMode === 'claim_required' ? 'Set the password' : 'Sign in'}
        titleId="admin-sign-in"
        lede={
          authMode === 'claim_required'
            ? 'This password opens clinic licenses and dietician accounts.'
            : 'Clinic licenses and dietician accounts.'
        }
      >
        {authMode === 'loading' ? (
          <div className="py-8 text-sm text-ink-soft">Checking admin setup</div>
        ) : authMode === 'claim_required' ? (
          <form onSubmit={handleClaimAdmin} className="space-y-4" aria-labelledby="admin-sign-in">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="admin-new-password" className="text-[13px] text-ink-soft">
                Password, at least 6 characters
              </label>
              <input
                id="admin-new-password"
                name="new-password"
                type="password"
                autoComplete="new-password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                className="h-10 w-full px-3 text-sm border border-ink/15 rounded-lg bg-paper"
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="admin-confirm-password" className="text-[13px] text-ink-soft">
                Confirm password
              </label>
              <input
                id="admin-confirm-password"
                name="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                className="h-10 w-full px-3 text-sm border border-ink/15 rounded-lg bg-paper"
                required
              />
            </div>
            {authError && (
              <div role="alert" className="text-[13px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {authError}
              </div>
            )}
            <button
              type="submit"
              disabled={authBusy}
              className="h-11 px-5 bg-herb hover:bg-herb-deep text-white text-sm font-medium rounded-lg disabled:opacity-60"
            >
              {authBusy ? 'Saving' : 'Set password'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleAdminLogin} className="space-y-4" aria-labelledby="admin-sign-in">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="admin-password" className="text-[13px] text-ink-soft">
                Password
              </label>
              <input
                id="admin-password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                className="h-10 w-full px-3 text-sm border border-ink/15 rounded-lg bg-paper"
                required
              />
            </div>
            {authError && (
              <div role="alert" className="text-[13px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {authError}
              </div>
            )}
            <button
              type="submit"
              disabled={authBusy}
              className="h-11 px-5 bg-herb hover:bg-herb-deep text-white text-sm font-medium rounded-lg disabled:opacity-60"
            >
              {authBusy ? 'Checking' : 'Sign in'}
            </button>
          </form>
        )}
      </AuthSplit>
    );
  }

  const filteredDoctors = (overview?.doctors ?? []).filter((doc) => {
    const matchesStatus = statusFilter === 'all' || doc.status === statusFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchesQuery =
      !q ||
      doc.clinicName.toLowerCase().includes(q) ||
      doc.doctorName.toLowerCase().includes(q) ||
      doc.doctorCode.toLowerCase().includes(q) ||
      doc.city.toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[44px] sm:text-[56px] text-ink">
            Clinics
          </h1>
          <p className="text-sm text-ink-soft mt-1">
            Add a clinic, then issue the dietician id and password.
          </p>
          {testNotice && <p className="text-sm text-teal-800 mt-2 break-words">{testNotice}</p>}
        </div>
        <button
          onClick={handleSendTestToAllPatients}
          disabled={testSending}
          className="inline-flex items-center gap-2 px-4 py-2.5 border border-teal-700 text-teal-800 hover:bg-teal-50 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          {testSending ? 'Sending…' : 'Test WhatsApp to all patients'}
        </button>
        <button
          onClick={() => setShowAddForm((prev) => !prev)}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <UserPlus className="w-4 h-4" />
          {showAddForm ? 'Close Form' : 'Add Clinic / Dietician'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs text-slate-500">Total Clinics Sold</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {overview?.stats.totalClinics ?? 0}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Active Licenses</div>
          <div className="text-2xl font-semibold text-emerald-700 font-mono tabular-nums mt-1">
            {overview?.stats.activeClinics ?? 0}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Connected Patients</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {overview?.stats.totalPatients ?? 0}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Software Monthly Revenue</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            ₹{(overview?.stats.softwareMrrInr ?? 0).toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Newly Issued Credential Handoff Banner */}
      {lastIssuedCredentials && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-emerald-950">
              Dietician Credentials Ready — {lastIssuedCredentials.clinicName}
            </div>
            <div className="text-xs text-emerald-900 font-mono">
              Dietician: {lastIssuedCredentials.doctorName} · ID: {lastIssuedCredentials.doctorCode} ·
              Password: {lastIssuedCredentials.password}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() =>
                handleCopyCredentials(
                  `Nutriz Dietician Login\nClinic: ${lastIssuedCredentials.clinicName}\nDoctor ID: ${lastIssuedCredentials.doctorCode}\nPassword: ${lastIssuedCredentials.password}`,
                  'handoff'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-emerald-300 text-emerald-900 text-xs font-medium rounded-lg hover:bg-emerald-100 transition-colors"
            >
              {copiedId === 'handoff' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId === 'handoff' ? 'Copied' : 'Copy Credentials'}
            </button>
            <button
              onClick={() => onSwitchToDoctorLogin(lastIssuedCredentials.doctorCode)}
              className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              Test Dietician Login
            </button>
          </div>
        </div>
      )}

      {/* Add Clinic / Dietician Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateDoctor}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Onboard New Clinic & Provision Dietician Login
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Assign a unique Dietician ID and Password so the dietician can log in and add patients.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Clinic Name *</label>
              <input
                type="text"
                value={clinicName}
                onChange={(e) => setClinicName(e.target.value)}
                placeholder="e.g., Arogya Nutrition Clinic"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Dietician Full Name *</label>
              <input
                type="text"
                value={doctorName}
                onChange={(e) => setDoctorName(e.target.value)}
                placeholder="e.g., Priya Sharma"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Specialization</label>
              <input
                type="text"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Dietician Contact Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98200 11223"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Software License Tier
              </label>
              <select
                value={licenseTier}
                onChange={(e) => handleTierChange(e.target.value as LicenseTier)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="Clinic Starter">Clinic Starter (₹4,999/mo)</option>
                <option value="Multi-Practitioner">Multi-Practitioner (₹9,999/mo)</option>
                <option value="Enterprise">Enterprise (₹19,999/mo)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Monthly Software Fee (₹)
              </label>
              <input
                type="number"
                value={monthlyFeeInr}
                onChange={(e) => setMonthlyFeeInr(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Dietician Login ID *
              </label>
              <input
                type="text"
                value={doctorCode}
                onChange={(e) => setDoctorCode(e.target.value.toUpperCase())}
                placeholder="e.g., DR-PRIYA01"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Dietician Password *
              </label>
              <input
                type="text"
                value={doctorPassword}
                onChange={(e) => setDoctorPassword(e.target.value)}
                placeholder="Min 4 characters"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                required
              />
            </div>
          </div>

          {createError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {createError}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingDoctor}
              className="inline-flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              {creatingDoctor ? 'Provisioning…' : 'Create Clinic & Issue Dietician ID'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search clinic, doctor, city, or ID…"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {(['all', 'active', 'suspended'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap ${
                statusFilter === tab
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* Clinics Data Grid */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loadingData ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading clinic accounts…</div>
        ) : dataError ? (
          <div className="p-8 text-center text-sm text-red-700">{dataError}</div>
        ) : filteredDoctors.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-sm font-medium text-slate-900">No clinics onboarded yet</div>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Add your first clinic and doctor to generate their Nutriz ID and password.
            </p>
            <button
              onClick={() => setShowAddForm(true)}
              className="px-4 py-2 bg-teal-700 text-white text-xs font-medium rounded-lg hover:bg-teal-800"
            >
              Add First Clinic / Dietician
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Clinic & Dietician</th>
                  <th className="py-3 px-4">Dietician ID</th>
                  <th className="py-3 px-4">License Tier</th>
                  <th className="py-3 px-4 text-right">Monthly Fee</th>
                  <th className="py-3 px-4 text-right">Patients</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredDoctors.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-900">{doc.clinicName}</div>
                      <div className="text-xs text-slate-500">
                        {doc.doctorName} · {doc.city}
                        {doc.phone ? ` · ${doc.phone}` : ''}
                      </div>
                      <div className="text-[11px] mt-0.5">
                        {welcomeNotice?.id === doc.id ? (
                          <span className={welcomeNotice.ok ? 'text-emerald-700' : 'text-red-700'}>
                            {welcomeNotice.text}
                          </span>
                        ) : doc.whatsappWelcomeSentAt ? (
                          <span className="text-emerald-700">WhatsApp welcome sent</span>
                        ) : doc.whatsappWelcomeError ? (
                          <span className="text-red-700" title={doc.whatsappWelcomeError}>
                            WhatsApp welcome not delivered
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-800">
                      {doc.doctorCode}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700">{doc.licenseTier}</td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      ₹{doc.monthlyFeeInr.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {doc.patientCount} ({doc.activePlansCount} active)
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium">
                      <span
                        className={
                          doc.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                        }
                      >
                        {doc.status === 'active' ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => onSwitchToDoctorLogin(doc.doctorCode)}
                          className="text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
                        >
                          Dietician Login
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          onClick={() => {
                            setResetTarget(doc);
                            setNewPasswordInput('');
                          }}
                          className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap inline-flex items-center gap-1"
                        >
                          <KeyRound className="w-3 h-3" />
                          Reset PW
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          onClick={() => handleSendDoctorWelcome(doc)}
                          disabled={welcomeSending === doc.id || !doc.phone}
                          className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap disabled:opacity-50"
                        >
                          {welcomeSending === doc.id ? 'Sending…' : 'Send WA Welcome'}
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          onClick={() => handleToggleStatus(doc)}
                          className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                        >
                          {doc.status === 'active' ? 'Suspend' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* WhatsApp & Grok Bot Integration Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Link2 className="w-4 h-4 text-teal-700" />
              WhatsApp & Grok Bot Integration Links
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Give these webhook links to your Grok WhatsApp bot so patient texts and meal photos
              sync directly with Nutriz.
            </p>
          </div>
          <button
            type="button"
            disabled={botConfigBusy}
            onClick={handleRotateBotKey}
            className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {hasBotKey ? 'Rotate Bot Key' : 'Generate Grok Bot Key'}
          </button>
        </div>

        {(() => {
          const origin = typeof window !== 'undefined' ? window.location.origin : '';
          const botWebhookBase = `${origin}/api/bot/whatsapp`;
          const botOutboxBase = `${origin}/api/bot/outbox`;
          const metaWebhook = `${origin}/api/webhooks/whatsapp`;
          const fullBotLink = issuedBotKey ? `${botWebhookBase}?key=${issuedBotKey}` : botWebhookBase;

          return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-3">
                <div>
                  <div className="text-xs font-medium text-slate-700 mb-1">
                    1. Grok Bot Inbound Webhook (POST)
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={fullBotLink}
                      className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyCredentials(fullBotLink, 'bot-inbound')}
                      className="inline-flex items-center gap-1 px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      {copiedId === 'bot-inbound' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === 'bot-inbound' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono mt-1">
                    Body: {`{"phone":"+91...","message":"Meal skip hua","imageBase64":"optional"}`}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-700 mb-1">
                    2. Reminders & Nudges Outbox (GET)
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={issuedBotKey ? `${botOutboxBase}?key=${issuedBotKey}` : botOutboxBase}
                      className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyCredentials(
                          issuedBotKey ? `${botOutboxBase}?key=${issuedBotKey}` : botOutboxBase,
                          'bot-outbox'
                        )
                      }
                      className="inline-flex items-center gap-1 px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      {copiedId === 'bot-outbox' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === 'bot-outbox' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <form onSubmit={handleSaveBotWebhook} className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700">
                    3. Grok Bot Outbound Callback URL (Optional HTTPS Push)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={grokBotWebhookUrl}
                      onChange={(e) => setGrokBotWebhookUrl(e.target.value)}
                      placeholder="https://your-grok-bot.example.com/send-whatsapp"
                      className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <button
                      type="submit"
                      disabled={botConfigBusy}
                      className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
                    >
                      Save URL
                    </button>
                  </div>
                </form>

                <div>
                  <div className="text-xs font-medium text-slate-700 mb-1">
                    4. Meta WhatsApp Cloud API Webhook (GET / POST)
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={metaWebhook}
                      className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyCredentials(metaWebhook, 'meta-webhook')}
                      className="inline-flex items-center gap-1 px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      {copiedId === 'meta-webhook' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === 'meta-webhook' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {whatsAppStatus && (
          <div className="border border-slate-200 rounded-lg p-4 space-y-3">
            <div>
              <div className="text-xs font-medium text-slate-800">WhatsApp delivery</div>
              <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                Clinic time zone: {whatsAppStatus.appTimeZone}. Meta Cloud API:{' '}
                {whatsAppStatus.metaConfigured ? 'token and phone number id are set' : 'not configured'}.
                Template language: {whatsAppStatus.templateLanguage}. Names in use — welcome:{' '}
                {whatsAppStatus.templates.welcome || 'not set'}, meal:{' '}
                {whatsAppStatus.templates.mealReminder || 'not set'}, nudge:{' '}
                {whatsAppStatus.templates.nudge || 'not set'}, water:{' '}
                {whatsAppStatus.templates.water || 'not set'}.
              </p>
            </div>
            {whatsAppStatus.recentDeliveryIssues.length === 0 ? (
              <p className="text-xs text-slate-500">No Meta delivery errors yet.</p>
            ) : (
              <ul className="space-y-2" aria-label="WhatsApp delivery errors">
                {whatsAppStatus.recentDeliveryIssues.map((issue) => (
                  <li
                    key={issue.id}
                    className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg px-3 py-2 space-y-1"
                  >
                    <div className="font-medium">
                      {issue.patientName}
                      {issue.patientCode ? ` (${issue.patientCode})` : ''} · {issue.category}
                    </div>
                    <div>{issue.deliveryError}</div>
                    <div className="text-[11px] text-red-800/80">
                      {new Date(issue.timestamp).toLocaleString()} · {issue.textPreview}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {botConfigMsg && (
          <div className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-3.5 py-2">
            {botConfigMsg}
          </div>
        )}
      </div>

      {/* Password Reset Modal */}
      {resetTarget && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleResetPassword}
            className="bg-white border border-slate-200 rounded-xl p-6 w-full max-w-sm space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900">
              Reset Password — {resetTarget.doctorCode}
            </h3>
            <p className="text-xs text-slate-500">
              Enter a new password for {resetTarget.doctorName} ({resetTarget.clinicName}).
            </p>
            <input
              type="text"
              value={newPasswordInput}
              onChange={(e) => setNewPasswordInput(e.target.value)}
              placeholder="New password (min 4 chars)"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              required
              minLength={4}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                Save New Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
