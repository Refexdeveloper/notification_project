import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { apiV1Fetch } from '@/services/backendApi';
import type { AppRecordRow } from '@/services/appRecordsApi';
import { assignedRecordLabel } from '@/lib/appDashboardClientFilter';
import { displayWhen } from '@/lib/dashboardEmpty';
import { leadSlaDisplay } from '@/lib/leadSla';
import {
  buildLeadWorkflow,
  leadWorkflowHeadline,
  type LeadWorkflowStep,
} from '@/lib/leadWorkflow';
import { stampWorkflowTimeline, workflowRequestClock } from '@/lib/workflowTimeline';
import { WorkflowStatusHeading, WorkflowStepClock } from '@/components/feature/WorkflowStepClock';

type ApiWorkflow = {
  workflow?: Array<{ name?: string; assignee?: string; status?: string; state?: string }>;
};

type Props = {
  row: AppRecordRow | null;
  onClose: () => void;
};

function fieldValue(value: unknown): string {
  const text = String(value || '').trim();
  return text && text !== '—' ? text : '—';
}

function statusLabel(row: AppRecordRow): string {
  const raw = String(row.status || row.status_raw || row.current_step || '').trim();
  if (/reject/.test(raw)) return 'Rejected';
  if (/withdraw/.test(raw)) return 'Withdrawn';
  if (/closed|completed|done/i.test(raw)) return 'Closed';
  if (/inprogress|in progress|open/i.test(raw)) return 'Open';
  return raw || '—';
}

function detailFields(row: AppRecordRow): Array<{ label: string; value: string; pill?: boolean }> {
  const status = statusLabel(row);
  return [
    { label: 'Lead ID', value: fieldValue(row.request_id || row.id) },
    { label: 'Lead name', value: fieldValue(row.subject) },
    { label: 'Owner', value: fieldValue(row.requested_by) },
    { label: 'Assigned to', value: fieldValue(assignedRecordLabel(row)) },
    { label: 'Status', value: status, pill: status !== '—' },
    { label: 'Entity', value: fieldValue(row.entity) },
    { label: 'Website', value: fieldValue(row.website || row.website_name) },
    { label: 'Created', value: displayWhen(String(row.created_at || '')) },
    { label: 'SLA', value: leadSlaDisplay(row).primary || '—' },
  ];
}

function stepTone(step: LeadWorkflowStep): { dot: string; text: string } {
  if (step.state === 'done' && /rejected|withdrawn/i.test(step.status)) {
    return { dot: 'border-rose-500 bg-rose-500', text: 'text-rose-600' };
  }
  if (step.state === 'done') {
    return { dot: 'border-[#14B8A6] bg-[#14B8A6]', text: 'text-[#0F766E]' };
  }
  if (step.state === 'current') {
    return { dot: 'border-[#14B8A6] bg-white ring-4 ring-[#CCFBF1]', text: 'text-[#0F766E]' };
  }
  return { dot: 'border-slate-300 bg-white', text: 'text-slate-400' };
}

export default function LeadWorkflowDialog({ row, onClose }: Props) {
  const [apiSteps, setApiSteps] = useState<ApiWorkflow['workflow'] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!row) return undefined;
    const instanceId = String(row.id || '').trim();
    if (!instanceId) return undefined;
    let cancelled = false;
    setLoading(true);
    setApiSteps(null);
    const params = new URLSearchParams({ environment: 'production' });
    const processId = String(row.process_id || 'Lead_tracker_1_A00').trim();
    if (/^[A-Za-z0-9_]+$/.test(processId)) params.set('process_id', processId);
    apiV1Fetch<ApiWorkflow>(
      `/dashboard/records/${encodeURIComponent(instanceId)}/timeline?${params.toString()}`,
      { cache: 'no-store' },
      { timeoutMs: 20000 },
    ).then((res) => {
      if (cancelled) return;
      setApiSteps(res.ok && res.data?.workflow?.length ? res.data.workflow : null);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [row]);

  useEffect(() => {
    if (!row) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [row, onClose]);

  const steps = useMemo(
    () => (row ? stampWorkflowTimeline(buildLeadWorkflow(row, apiSteps), row, apiSteps) : []),
    [row, apiSteps],
  );
  const clock = row ? workflowRequestClock(row) : { opened: '', closed: '', aging: '' };
  const headline = row ? leadWorkflowHeadline(row, steps) : '';

  if (!row) return null;

  const title = fieldValue(row.request_id || row.subject || 'Lead');
  const website = fieldValue(row.website || row.website_name);
  const fields = detailFields(row);
  const startStep = steps[0];
  const branchSteps = steps.slice(1);

  const dialog = (
    <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto bg-slate-900/35 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label={`Workflow status for ${title}`}>
      <button type="button" className="absolute inset-0" aria-label="Close workflow" onClick={onClose} />
      <div className="relative z-10 w-full max-w-5xl rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,23,42,0.25)]">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-slate-900">{title}</p>
            {row.subject ? <p className="mt-0.5 truncate text-sm text-slate-500">{String(row.subject)}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
          >
            <X className="h-3.5 w-3.5" />
            Close
          </button>
        </div>

        <div className="px-5 py-5">
          <WorkflowStatusHeading
            opened={clock.opened}
            closed={clock.closed}
            aging={clock.aging}
            headline={headline}
            headlineClassName={/rejected|withdrawn/i.test(headline) ? 'text-rose-600' : 'text-[#0F766E]'}
          />
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-[#0F766E]" />
              Loading workflow…
            </div>
          ) : (
            <div className="overflow-x-auto pb-2">
              <div className="flex min-w-max items-start gap-4 px-2">
                {startStep ? (
                  <div className="flex w-[7.5rem] shrink-0 flex-col items-center text-center">
                    <span className={`h-3.5 w-3.5 rounded-full border-2 ${stepTone(startStep).dot}`} />
                    <p className="mt-3 text-xs font-semibold leading-snug text-slate-800">{startStep.name}</p>
                    {startStep.assignee ? <p className="mt-1 text-[11px] leading-snug text-slate-500">{startStep.assignee}</p> : null}
                    <p className={`mt-1 text-[11px] font-medium ${stepTone(startStep).text}`}>{startStep.status}</p>
                    <WorkflowStepClock at={startStep.at} aging={startStep.aging} />
                  </div>
                ) : null}
                <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">{website}</p>
                  <div className="relative flex gap-1">
                    <div className="absolute left-8 right-8 top-[7px] h-px bg-slate-200" />
                    {branchSteps.map((step) => {
                      const tone = stepTone(step);
                      return (
                        <div key={step.name} className="relative z-10 flex w-[7.5rem] shrink-0 flex-col items-center text-center">
                          <span className={`h-3.5 w-3.5 rounded-full border-2 ${tone.dot}`} />
                          <p className="mt-3 text-xs font-semibold leading-snug text-slate-800">{step.name}</p>
                          {step.assignee ? <p className="mt-1 text-[11px] leading-snug text-slate-500">{step.assignee}</p> : null}
                          <p className={`mt-1 text-[11px] font-medium ${tone.text}`}>{step.status}</p>
                          <WorkflowStepClock at={step.at} aging={step.aging} />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
            {fields.map((field) => (
              <div key={field.label}>
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">{field.label}</p>
                <div className="mt-1 min-h-[38px] rounded-lg bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800">
                  {field.pill ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-[#0F766E] ring-1 ring-[#99F6E4]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#14B8A6]" />
                      {field.value}
                    </span>
                  ) : field.value}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}
