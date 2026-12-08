/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, type ReactNode } from 'react';
import { Menu, Shield, Stethoscope, UserRound, X } from 'lucide-react';
import { apiRequest } from './api.ts';
import { AdminPortal } from './components/AdminPortal.tsx';
import { DoctorPortal } from './components/DoctorPortal.tsx';
import { PatientPortal } from './components/PatientPortal.tsx';
import { WhatsAppCompanion } from './components/WhatsAppCompanion.tsx';
import { WorkflowGuide } from './components/WorkflowGuide.tsx';
import type { DoctorAccount, PatientRecord } from './types.ts';

type WorkspaceView = 'home' | 'admin' | 'doctor' | 'patient' | 'whatsapp' | 'flow';

const NAV: { id: Exclude<WorkspaceView, 'home'>; label: string }[] = [
  { id: 'doctor', label: 'Dietician' },
  { id: 'patient', label: 'Patient' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'admin', label: 'Grok Admin' },
  { id: 'flow', label: 'Workflow' },
];

/** State kept in sessionStorage: survives a page reload, cleared when the tab is closed. */
function useSessionState<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const update = (next: T) => {
    setValue(next);
    try {
      if (next === null || next === undefined) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage blocked (private mode): keep it in memory only.
    }
  };
  return [value, update];
}

export default function App() {
  const [view, setView] = useSessionState<WorkspaceView>('nutriz.view', 'home');
  const [menuOpen, setMenuOpen] = useState(false);

  // Bearer tokens live in sessionStorage: a reload keeps you signed in, closing the tab signs you out.
  const [adminToken, setAdminToken] = useSessionState<string | null>('nutriz.adminToken', null);
  const [doctorToken, setDoctorToken] = useSessionState<string | null>('nutriz.doctorToken', null);
  const [doctorProfile, setDoctorProfile] = useSessionState<DoctorAccount | null>('nutriz.doctorProfile', null);
  const [prefillDoctorCode, setPrefillDoctorCode] = useState<string | undefined>(undefined);

  const [doctorPatients, setDoctorPatients] = useState<PatientRecord[]>([]);
  const [patientToken, setPatientToken] = useSessionState<string | null>('nutriz.patientToken', null);
  const [activePatientId, setActivePatientId] = useSessionState<string | null>('nutriz.activePatientId', null);

  const syncDoctorPatients = async (token: string) => {
    try {
      const res = await apiRequest<{ patients: PatientRecord[] }>('/api/doctor/patients', {
        token,
      });
      setDoctorPatients(res.patients);
      if (res.patients.length > 0 && !activePatientId) {
        setActivePatientId(res.patients[0].id);
      }
    } catch {
      // Ignore if doctor has no patients yet
    }
  };

  const openView = (next: WorkspaceView) => {
    setMenuOpen(false);
    setView(next);
  };

  const handleOpenPatientTab = async (target: 'patient' | 'whatsapp') => {
    openView(target);
    if (doctorToken) {
      await syncDoctorPatients(doctorToken);
    }
  };

  const handleSignOutCurrent = () => {
    if (view === 'admin') {
      setAdminToken(null);
    } else if (view === 'doctor') {
      setDoctorToken(null);
      setDoctorProfile(null);
      setDoctorPatients([]);
    } else if (view === 'patient' || view === 'whatsapp') {
      setPatientToken(null);
      setActivePatientId(null);
    }
  };

  const isSignedInForCurrentView =
    (view === 'admin' && Boolean(adminToken)) ||
    (view === 'doctor' && Boolean(doctorToken)) ||
    ((view === 'patient' || view === 'whatsapp') &&
      Boolean(patientToken || doctorToken || adminToken));

  const goNav = (id: Exclude<WorkspaceView, 'home'>) => {
    if (id === 'patient' || id === 'whatsapp') {
      void handleOpenPatientTab(id);
      return;
    }
    openView(id);
  };

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-paper focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>

      {view === 'home' ? (
        <Home onOpen={goNav} />
      ) : (
        <>
          <header className="sticky top-0 z-30 bg-white border-b border-[#d3e8f5]">
            <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-14 flex items-center gap-6">
              <button
                type="button"
                onClick={() => openView('home')}
                className="text-[16px] font-medium text-ink shrink-0"
              >
                Nutriz
              </button>

              <nav className="hidden md:flex items-center gap-1 min-w-0" aria-label="Sections">
                {NAV.map((item) => {
                  const active = view === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => goNav(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`h-8 px-3 text-sm rounded-lg ${
                        active ? 'bg-raised text-ink' : 'text-ink-soft hover:bg-raised/70'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              <div className="ml-auto flex items-center gap-2">
                {isSignedInForCurrentView ? (
                  <button
                    type="button"
                    onClick={handleSignOutCurrent}
                    className="h-8 px-3 text-sm text-ink-soft hover:text-ink"
                  >
                    Sign out
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => goNav('doctor')}
                    className="hidden sm:inline h-8 px-3 text-sm text-ink-soft hover:text-ink"
                  >
                    Dietician sign in
                  </button>
                )}
                <button
                  type="button"
                  className="md:hidden h-9 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-ink/10 text-sm"
                  aria-expanded={menuOpen}
                  aria-controls="section-menu"
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  {menuOpen ? <X size={16} strokeWidth={1.5} /> : <Menu size={16} strokeWidth={1.5} />}
                  Menu
                </button>
              </div>
            </div>
            {menuOpen && (
              <div id="section-menu" className="md:hidden border-t border-ink/8 px-4 py-2">
                {NAV.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => goNav(item.id)}
                    className="flex w-full h-10 items-center text-sm text-ink"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </header>

          <main id="main" className="ft-rise flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-8 py-6 sm:py-8">
        {view === 'admin' && (
          <AdminPortal
            adminToken={adminToken}
            onAdminAuthenticated={(token) => setAdminToken(token)}
            onSwitchToDoctorLogin={(code) => {
              setPrefillDoctorCode(code);
              setView('doctor');
            }}
          />
        )}

        {view === 'doctor' && (
          <DoctorPortal
            doctorToken={doctorToken}
            doctorProfile={doctorProfile}
            prefillDoctorCode={prefillDoctorCode}
            onDoctorAuthenticated={(token, doc) => {
              setDoctorToken(token);
              setDoctorProfile(doc);
            }}
            onOpenPatientWhatsApp={(patientId, pToken) => {
              setActivePatientId(patientId);
              setPatientToken(pToken);
              if (doctorToken) {
                syncDoctorPatients(doctorToken);
              }
              setView('whatsapp');
            }}
          />
        )}

        {view === 'patient' && (
          <PatientPortal
            activePatientId={activePatientId}
            activeToken={doctorToken ?? adminToken ?? patientToken}
            doctorPatients={doctorPatients}
            onPatientAuthenticated={(patientId, pToken) => {
              setActivePatientId(patientId);
              setPatientToken(pToken);
            }}
            onSelectPatientId={(patientId) => setActivePatientId(patientId)}
            onOpenWhatsAppCoach={() => handleOpenPatientTab('whatsapp')}
          />
        )}

        {view === 'whatsapp' && (
          <WhatsAppCompanion
            activePatientId={activePatientId}
            activeToken={doctorToken ?? adminToken ?? patientToken}
            doctorPatients={doctorPatients}
            onPatientAuthenticated={(patientId, pToken) => {
              setActivePatientId(patientId);
              setPatientToken(pToken);
            }}
            onSelectPatientId={(patientId) => setActivePatientId(patientId)}
          />
        )}

        {view === 'flow' && <WorkflowGuide onNavigate={(target) => openView(target)} />}
          </main>
        </>
      )}
    </div>
  );
}

function Home({
  onOpen,
}: {
  onOpen: (id: 'doctor' | 'patient' | 'admin') => void;
}) {
  return (
    <div className="min-h-screen flex flex-col bg-canvas">
      <header className="h-12 px-5 sm:px-10 flex items-center justify-between bg-white">
        <div className="text-[17px] font-semibold tracking-[-0.02em]">Nutriz</div>
        <div className="text-sm text-ink-soft">by Grok</div>
      </header>

      <main id="main" className="flex-1 px-5 sm:px-10 pb-16">
        <div className="max-w-[1200px] mx-auto pt-8 sm:pt-10">
          <h1 className="max-w-[16ch] text-[40px] sm:text-[60px] text-ink">
            The clinic chart for every meal.
          </h1>
          <p className="mt-5 max-w-[36rem] text-[19px] leading-7 text-ink-soft">
            A dietician approves the month. WhatsApp reminds the patient an hour before each meal.
            A photo is what marks it done.
          </p>

          <div className="shelf mt-10" aria-label="Choose a role">
            <RoleTile
              icon={<Stethoscope size={22} strokeWidth={1.5} aria-hidden="true" />}
              title="Dietician"
              detail="Clinic id and password"
              action="Sign in"
              tone="lake"
              onClick={() => onOpen('doctor')}
            />
            <RoleTile
              icon={<UserRound size={22} strokeWidth={1.5} aria-hidden="true" />}
              title="Patient"
              detail="Code and the last 4 digits of the phone"
              action="Open"
              tone="mint"
              onClick={() => onOpen('patient')}
            />
            <RoleTile
              icon={<Shield size={22} strokeWidth={1.5} aria-hidden="true" />}
              title="Grok Admin"
              detail="Clinic licenses and dietician passwords"
              action="Open"
              tone="peri"
              onClick={() => onOpen('admin')}
            />
          </div>

          <figure className="mt-8 sm:mt-12 tile overflow-hidden">
            <img
              src="/src/assets/images/fittrack-hero-meal.jpg"
              alt="A home-cooked plate of poha, dal, and curd on a pale blue clinic table"
              width={1600}
              height={900}
              fetchPriority="high"
              className="w-full h-[340px] sm:h-[480px] object-cover object-[72%_72%]"
            />
          </figure>
          <p className="mt-4 text-sm text-ink-soft">Nutriz by Grok · Grok Media Private Limited</p>
        </div>
      </main>
    </div>
  );
}

function RoleTile({
  icon,
  title,
  detail,
  action,
  tone,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  action: string;
  tone: 'lake' | 'mint' | 'peri';
  onClick: () => void;
}) {
  const toneClass =
    tone === 'lake' ? 'bg-lake' : tone === 'mint' ? 'bg-mint' : 'bg-peri';
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${toneClass} w-[280px] sm:w-[300px] min-h-[188px] rounded-[28px] p-6 text-left flex flex-col text-ink hover:brightness-[0.98]`}
    >
      {icon}
      <span className="mt-8 text-[28px] font-semibold tracking-[-0.03em]">{title}</span>
      <span className="mt-1 text-[15px] text-ink-soft leading-snug">{detail}</span>
      <span className="mt-auto pt-6 text-[15px] font-medium text-herb">{action}</span>
    </button>
  );
}
