import { Check, ChevronRight } from 'lucide-react';
import type { WorkflowTrailStep } from '@/lib/workflowTimeline';

const AVATAR_TONES = [
  { bg: 'bg-sky-100', text: 'text-sky-600' },
  { bg: 'bg-emerald-100', text: 'text-emerald-600' },
  { bg: 'bg-violet-100', text: 'text-violet-600' },
  { bg: 'bg-amber-100', text: 'text-amber-700' },
  { bg: 'bg-rose-100', text: 'text-rose-600' },
];

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1
    ? `${parts[0][0]}${parts[parts.length - 1][0]}`
    : (parts[0] || '').slice(0, 2);
  return letters.toUpperCase();
}

function avatarTone(name: string): { bg: string; text: string } {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash + name.charCodeAt(i)) % AVATAR_TONES.length;
  return AVATAR_TONES[hash];
}

function trailWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

function pillClass(step: WorkflowTrailStep): string {
  if (step.state === 'skipped' || step.state === 'upcoming') return 'bg-slate-100 text-slate-500';
  if (step.state === 'current') return 'bg-sky-50 text-sky-700';
  if (/reject|withdraw|return|sent back/i.test(step.status)) return 'bg-rose-50 text-rose-600';
  return 'bg-emerald-50 text-emerald-600';
}

function StepMark({ step }: { step: WorkflowTrailStep }) {
  if (step.state === 'done') {
    return (
      <span className="relative z-10 flex h-6 w-6 items-center justify-center rounded-full bg-[#22C55E] text-white">
        <Check className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
    );
  }
  if (step.state === 'current') {
    return (
      <span className="relative z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#22C55E] bg-white text-[#22C55E]">
        <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.5} />
      </span>
    );
  }
  return (
    <span className="relative z-10 flex h-6 w-6 items-center justify-center rounded-full bg-slate-300 text-white">
      <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.5} />
    </span>
  );
}

export function WorkflowTrail({ steps }: { steps: WorkflowTrailStep[] }) {
  if (!steps.length) return null;
  return (
    <ol className="max-w-xl">
      {steps.map((step, index) => {
        const when = step.at ? trailWhen(step.at) : '';
        const tone = step.assignee ? avatarTone(step.assignee) : null;
        return (
          <li key={`${step.name}-${index}`} className="flex gap-3">
            <div className="flex w-6 flex-col items-center">
              <StepMark step={step} />
              {index < steps.length - 1 ? <span className="w-px flex-1 bg-slate-200" /> : null}
            </div>
            <div className={`min-w-0 flex-1 ${index < steps.length - 1 ? 'pb-4' : ''}`}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-slate-800">{step.name}</p>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${pillClass(step)}`}>{step.status}</span>
              </div>
              {step.assignee || when ? (
                <div className="mt-1.5 flex items-start gap-2">
                  {step.assignee ? (
                    <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${tone?.bg} ${tone?.text}`}>
                      {initials(step.assignee)}
                    </span>
                  ) : null}
                  <span className="min-w-0">
                    {step.assignee ? <span className="block text-sm text-slate-600">{step.assignee}</span> : null}
                    {when ? <span className="block text-xs text-slate-400">{when}</span> : null}
                  </span>
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
