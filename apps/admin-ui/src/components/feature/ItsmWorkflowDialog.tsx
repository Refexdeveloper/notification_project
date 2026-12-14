import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { apiV1Fetch } from '@/services/backendApi';
import type { AppRecordRow } from '@/services/appRecordsApi';
import { displayWhen } from '@/lib/dashboardEmpty';
import { itsmHumanName, itsmSlaDisplay, itsmStageLabel } from '@/lib/itsmRecordDisplay';
import {
  buildItsmWorkflow,
  itsmWorkflowHeadline,
  type ItsmWorkflowStep,
} from '@/lib/itsmWorkflow';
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
  const raw = String(row.status_raw || row.status || '').trim();
  if (/inprogress|in progress|open/i.test(raw)) return 'Open';
  if (/completed|closed|done/i.test(raw)) return 'Closed';
  if (/rejected/i.test(raw)) return 'Rejected';
  if (/withdrawn/i.test(raw)) return 'Withdrawn';
  return raw || '—';
}

function detailFields(row: AppRecordRow): Array<{ label: string; value: string; pill?: boolean }> {
  const status = statusLabel(row);
  const stage = itsmStageLabel(row) || '—';
  return [
    { label: 'Request ID', value: fieldValue(row.request_id || row.id) },
    { label: 'Requester', value: fieldValue(row.requested_by) },
    { label: 'Company', value: fieldValue(row.company_name || row.company) },
    { label: 'Assigned to', value: fieldValue(itsmHumanName(row)) },
    { label: 'Stage', value: stage, pill: stage !== '—' },
    { label: 'Ticket status', value: status, pill: status !== '—' },
    { label: 'Category', value: fieldValue(row.category) },
    { label: 'Request type', value: fieldValue(row.ticket_type) },
    { label: 'Created', value: displayWhen(String(row.created_at || '')) },
    { label: 'SLA', value: itsmSlaDisplay(row).primary || '—' },
  ];
}

function stepTone(step: ItsmWorkflowStep): { dot: string; text: string } {
  if (step.state === 'skipped') {
    return { dot: 'border-slate-300 bg-slate-200', text: 'text-slate-500' };
  }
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

export default function ItsmWorkflowDialog({ row, onClose }: Props) {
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
    const processId = String(row.process_id || 'Live_IT_Service_Request_A00').trim();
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
    () => (row ? stampWorkflowTimeline(buildItsmWorkflow(row, apiSteps), row, apiSteps) : []),
    [row, apiSteps],
  );
  const clock = row ? workflowRequestClock(row) : { opened: '', closed: '', aging: '' };
  const headline = row ? itsmWorkflowHeadline(row, steps) : '';

  if (!row) return null;

  const title = fieldValue(row.request_id || row.subject || 'Request');
  const fields = detailFields(row);

  const dialog = (
    <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto bg-slate-900/35 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label={`Workflow status for ${title}`}>
      <button type="button" className="absolute inset-0" aria-label="Close workflow" onClick={onClose} />
      <div className="relative z-10 w-full max-w-5xl rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,23,42,0.25)]">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-slate-900">{title}</p>
            {row.requested_by ? <p className="mt-0.5 text-sm text-slate-500">{String(row.requested_by)}</p> : null}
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
              <div className="relative flex min-w-max gap-1 px-2">
                <div className="absolute left-8 right-8 top-[7px] h-px bg-slate-200" />
                {steps.map((step) => {
                  const tone = stepTone(step);
                  return (
                    <div key={step.name} className="relative z-10 flex w-[9.5rem] shrink-0 flex-col items-center text-center">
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
