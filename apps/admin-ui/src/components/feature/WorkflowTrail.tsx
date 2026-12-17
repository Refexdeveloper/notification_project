import { Calendar, Check, ChevronRight } from 'lucide-react';
import { workflowDueLabel, type WorkflowTrailStep } from '@/lib/workflowTimeline';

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
  if (step.state === 'current') return 'bg-amber-50 text-amber-700';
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
    <div className="overflow-x-auto pb-2">
      <ol className="relative flex min-w-max items-start px-2">
        <div className="absolute left-8 right-8 top-[11px] h-px bg-slate-200" />
        {steps.map((step, index) => {
          const when = step.at ? trailWhen(step.at) : '';
          const cards = (step.people?.length
            ? step.people
            : (step.assignees?.length ? step.assignees : (step.assignee ? [step.assignee] : []))
              .map((name) => ({ name, deadline: step.deadline })))
            .map((person) => ({ name: person.name.trim(), deadline: person.deadline || step.deadline || '' }))
            .filter((person) => person.name);
          return (
            <li key={`${step.name}-${index}`} className={`relative z-10 flex shrink-0 flex-col items-center px-2 text-center ${step.note || cards.some((person) => person.deadline) ? 'w-[16rem]' : 'w-[14rem]'}`}>
              <StepMark step={step} />
              <p className="mt-3 text-xs font-semibold leading-snug text-slate-800">{step.name}</p>
              <span className={`mt-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${pillClass(step)}`}>{step.status}</span>
              {cards.length ? (
                <span className="mt-2 flex w-full flex-col items-center gap-2">
                  {cards.map((person) => {
                    const tone = avatarTone(person.name);
                    const due = person.deadline && step.state === 'current' ? workflowDueLabel(person.deadline) : '';
                    const deadlineText = person.deadline && step.state === 'current' ? trailWhen(person.deadline) : '';
                    return (
                      <span key={person.name} className="flex max-w-full flex-col items-center gap-0.5">
                        <span className="inline-flex max-w-full items-start justify-center gap-1.5 text-[11px] leading-snug text-slate-600">
                          <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold ${tone.bg} ${tone.text}`}>
                            {initials(person.name)}
                          </span>
                          <span className="text-left">{person.name}</span>
                        </span>
                        {deadlineText ? <span className="text-[10px] leading-snug text-slate-400">Deadline: {deadlineText}</span> : null}
                        {due ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-orange-50 px-1.5 py-0.5 text-[10px] font-medium text-orange-600">
                            <Calendar className="h-3 w-3" />
                            {due}
                          </span>
                        ) : null}
                      </span>
                    );
                  })}
                </span>
              ) : null}
              {step.note ? (
                <p className="mt-2 rounded-lg bg-sky-50 px-2 py-1.5 text-left text-[11px] leading-snug text-sky-800">{step.note}</p>
              ) : null}
              {when ? <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{when}</p> : null}
              {step.aging ? <p className="mt-0.5 text-[11px] font-medium text-slate-600">Aging {step.aging}</p> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
