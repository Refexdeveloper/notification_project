import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { apiV1Fetch } from '@/services/backendApi';
import type { AppRecordRow } from '@/services/appRecordsApi';
import { displayWhen, formatInr } from '@/lib/dashboardEmpty';
import {
  isTravelAdvanceProcess,
  isTravelDeadlineSlaProcess,
  isTravelExpenseProcess,
  travelDeadlineSlaDisplay,
} from '@/lib/travelRecordDisplay';
import { travelAirSlaDisplay } from '@/lib/travelAirSla';
import { WorkflowStatusHeading } from '@/components/feature/WorkflowStepClock';
import { WorkflowTrail } from '@/components/feature/WorkflowTrail';
import { presentWorkflowTrail, workflowRequestClock, type WorkflowTrailEvent } from '@/lib/workflowTimeline';
import {
  buildTravelWorkflow,
  kissflowTravelProcessId,
  travelWorkflowHeadline,
  type TravelWorkflowApiStep,
} from '@/lib/travelWorkflow';

type ApiWorkflow = {
  workflow?: TravelWorkflowApiStep[];
  events?: WorkflowTrailEvent[];
};

type Props = {
  row: AppRecordRow | null;
  onClose: () => void;
};

function fieldValue(value: unknown): string {
  const text = String(value || '').trim();
  return text && text !== '—' ? text : '—';
}

function slaLabel(row: AppRecordRow): string {
  const display = isTravelDeadlineSlaProcess(row.process_id)
    ? travelDeadlineSlaDisplay(row)
    : travelAirSlaDisplay(row);
  return display.primary || '—';
}

function detailFields(row: AppRecordRow): Array<{ label: string; value: string; pill?: boolean }> {
  const expense = isTravelExpenseProcess(row.process_id);
  const advance = isTravelAdvanceProcess(row.process_id);
  const amount = row.amount == null ? '—' : formatInr(Number(row.amount));
  const current = fieldValue(row.current_step);
  const subjectId = String(row.subject || '').split(/\s+from\s+/i)[0]?.trim();
  const requestNo = subjectId && /[A-Za-z]{2,}-/.test(subjectId) ? subjectId : fieldValue(row.request_id || row.id);
  return [
    { label: expense ? 'Expense ID' : 'Request ID', value: requestNo },
    { label: 'Request date', value: displayWhen(String(row.created_at || row.expense_date || '')) },
    { label: 'Aging', value: workflowRequestClock(row).aging || '—' },
    { label: 'Requestor', value: fieldValue(row.requested_by) },
    expense
      ? { label: 'Expense type', value: fieldValue(row.expense_type) }
      : { label: advance ? 'Purpose' : 'Purpose', value: fieldValue(row.purpose) },
    { label: expense ? 'Total amount' : advance ? 'Advance amount' : 'Booking amount', value: amount },
    { label: 'Current step', value: current, pill: current !== '—' },
    { label: 'SLA', value: slaLabel(row) },
    { label: 'Assigned to', value: fieldValue(row.assigned_to) },
  ];
}

export default function TravelWorkflowDialog({ row, onClose }: Props) {
  const [apiSteps, setApiSteps] = useState<ApiWorkflow['workflow'] | null>(null);
  const [events, setEvents] = useState<WorkflowTrailEvent[] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!row) return undefined;
    const instanceId = String(row.id || '').trim();
    if (!instanceId) return undefined;
    let cancelled = false;
    setLoading(true);
    setApiSteps(null);
    setEvents(null);
    const params = new URLSearchParams({ environment: 'production' });
    const processId = kissflowTravelProcessId(row);
    if (processId) params.set('process_id', processId);
    apiV1Fetch<ApiWorkflow>(
      `/dashboard/records/${encodeURIComponent(instanceId)}/timeline?${params.toString()}`,
      { cache: 'no-store' },
      { timeoutMs: 20000 },
    ).then((res) => {
      if (cancelled) return;
      setApiSteps(res.ok && res.data?.workflow?.length ? res.data.workflow : null);
      setEvents(res.ok && res.data?.events?.length ? res.data.events : null);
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

  const steps = useMemo(() => (row ? buildTravelWorkflow(row, apiSteps) : []), [row, apiSteps]);
  const trail = useMemo(() => presentWorkflowTrail(apiSteps, events, steps, row), [apiSteps, events, steps, row]);
  const headline = row ? travelWorkflowHeadline(row, steps) : '';
  const clock = row ? workflowRequestClock(row) : { opened: '', closed: '', aging: '' };

  if (!row) return null;

  const title = String(row.subject || row.request_id || 'Request');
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
            <WorkflowTrail steps={trail} />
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
