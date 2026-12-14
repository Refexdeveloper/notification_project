import { displayWhen } from '@/lib/dashboardEmpty';

export function WorkflowStatusHeading({
  opened,
  closed,
  aging,
  headline,
  headlineClassName = 'text-[#0F766E]',
}: {
  opened?: string;
  closed?: string;
  aging?: string;
  headline: string;
  headlineClassName?: string;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h3 className="text-sm font-semibold text-slate-800">Workflow status</h3>
        {opened || aging ? (
          <p className="mt-0.5 text-xs text-slate-500">
            {opened ? `Timeline ${displayWhen(opened)}` : 'Timeline'}
            {closed ? ` to ${displayWhen(closed)}` : ''}
            {aging ? ` · Aging ${aging}` : ''}
          </p>
        ) : null}
      </div>
      <span className={`shrink-0 text-sm font-semibold ${headlineClassName}`}>{headline}</span>
    </div>
  );
}

export function WorkflowStepClock({ at, aging }: { at?: string; aging?: string }) {
  if (!at && !aging) return null;
  return (
    <>
      {at ? <p className="mt-1 text-[11px] leading-snug text-slate-500">{displayWhen(at)}</p> : null}
      {aging ? <p className="mt-0.5 text-[11px] font-medium text-slate-600">Aging {aging}</p> : null}
    </>
  );
}
