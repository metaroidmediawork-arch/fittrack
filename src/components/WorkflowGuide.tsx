import React from 'react';
import { ArrowRight } from 'lucide-react';

interface WorkflowGuideProps {
  onNavigate: (view: 'admin' | 'doctor' | 'whatsapp') => void;
}

const FLOW_STEPS = [
  {
    index: '01.',
    title: 'Grok Admin Provisions Clinics & Dieticians',
    detail:
      'Grok adds clinics purchasing the FitTrack software and generates a unique Dietician ID and Password for each dietician.',
    actionLabel: 'Open Grok Admin',
    target: 'admin' as const,
  },
  {
    index: '02.',
    title: 'Dietician Logs In & Adds Patient + Monthly Package',
    detail:
      'Using their ID & password, the dietician logs in, adds the patient, selects their 30-day monthly package, and enters clinical requirements.',
    actionLabel: 'Open Dietician Portal',
    target: 'doctor' as const,
  },
  {
    index: '03.',
    title: 'WhatsApp Connect + Automatic AI Monthly Diet Plan',
    detail:
      'Patient immediately gets a WhatsApp message ("You are connected with FitTrack"). Gemini AI generates a 30-day diet plan and sends it to the dietician for approval.',
    actionLabel: 'Review Pending Plans',
    target: 'doctor' as const,
  },
  {
    index: '04.',
    title: 'Dietician Approval Arms 1-Hour Pre-Meal & Water Reminders',
    detail:
      'Once approved, FitTrack dispatches the monthly plan to WhatsApp and triggers automated reminders 1 hour before every scheduled meal plus hydration alerts.',
    actionLabel: 'Open WhatsApp Companion',
    target: 'whatsapp' as const,
  },
  {
    index: '05.',
    title: 'Photo-Only Meal Completion, Nudges & Instant AI Help',
    detail:
      'Meals never mark Completed without an AI-verified food photo; follow-up nudges continue until proof arrives. Patients can also tap Meal Skip Hua, Cheat Day, or Bahar Ja Rahe Hai for instant AI guidance.',
    actionLabel: 'Test WhatsApp Flow',
    target: 'whatsapp' as const,
  },
];

export const WorkflowGuide: React.FC<WorkflowGuideProps> = ({ onNavigate }) => {
  return (
    <div className="max-w-4xl mx-auto space-y-8 py-4">
      <div className="space-y-2">
        <h1 className="text-[36px] text-ink">
          How a month runs
        </h1>
        <p className="text-base text-ink-soft max-w-2xl">
          Grok issues the dietician login. The dietician adds the patient. The plan waits for approval.
          WhatsApp reminds an hour before each meal. A photo is what marks the meal done.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        {FLOW_STEPS.map((step) => (
          <div
            key={step.index}
            className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="space-y-1 max-w-2xl">
              <h2 className="text-base font-semibold text-slate-900">
                <span className="font-mono text-teal-700 mr-2">{step.index}</span>
                {step.title}
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">{step.detail}</p>
            </div>
            <button
              onClick={() => onNavigate(step.target)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              {step.actionLabel}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
