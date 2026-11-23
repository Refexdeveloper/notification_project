import { ChevronDown, UserCheck } from 'lucide-react';
import AdoptionReportTable from '@/components/feature/AdoptionReportTable';
import { displayWhen } from '@/lib/dashboardEmpty';
import type { AdoptionFocus, AdoptionUser } from '@/lib/adoptionReport';

export const ADOPTION_REPORT_ID = 'ne-adoption-report';

/**
 * Collapsible Adoption report block used on app dashboards (main + embed).
 * Wraps AdoptionReportTable so KPI clicks can scroll/toggle the same section.
 */
export default function AdoptionReportCard({
  users,
  open,
  onToggle,
  focus,
  onFocusChange,
  companyLabel,
}: {
  users: AdoptionUser[];
  open: boolean;
  onToggle: () => void;
  focus: AdoptionFocus;
  onFocusChange: (next: AdoptionFocus) => void;
  companyLabel?: string | null;
}) {
  const count = Array.isArray(users) ? users.length : 0;
  return (
    <section
      id={ADOPTION_REPORT_ID}
      className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_4px_18px_rgba(112,144,176,0.10)]"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
      >
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">Adoption report</p>
          {companyLabel ? (
            <p className="mt-0.5 truncate text-xs text-slate-500">{companyLabel}</p>
          ) : null}
        </div>
        <span className="inline-flex shrink-0 items-center gap-2 text-xs font-semibold text-slate-500">
          <UserCheck className="h-3.5 w-3.5" />
          <span className="tabular-nums">{count}</span>
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open ? (
        <div className="border-t border-slate-100 px-2 pb-4 pt-2 sm:px-3">
          <AdoptionReportTable
            users={users}
            focus={focus}
            onFocusChange={onFocusChange}
            formatWhen={(value) => displayWhen(value)}
          />
        </div>
      ) : null}
    </section>
  );
}
