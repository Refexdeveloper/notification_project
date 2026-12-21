import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import type { AppRecordRow } from '@/services/appRecordsApi';
import { displayWhen, formatInr } from '@/lib/dashboardEmpty';
import { p2pSlaDisplay } from '@/lib/p2pSla';
import {
  buildP2pWorkflow,
  isP2pPurchaseOrder,
  p2pDocumentId,
  p2pStatusLabel,
  p2pWorkflowHeadline,
  type P2pInsight,
  type P2pWorkflowStep,
} from '@/lib/p2pWorkflow';
import { apiV1Fetch } from '@/services/backendApi';
import { presentWorkflowTrail, stampWorkflowTimeline, workflowRequestClock, type WorkflowTrailEvent } from '@/lib/workflowTimeline';
import { WorkflowStatusHeading } from '@/components/feature/WorkflowStepClock';
import { WorkflowTrail } from '@/components/feature/WorkflowTrail';

type Props = {
  row: AppRecordRow | null;
  onClose: () => void;
};

function fieldValue(value: unknown): string {
  const text = String(value || '').trim();
  return text && text !== '—' ? text : '—';
}

function detailFields(row: AppRecordRow): Array<{ label: string; value: string; pill?: boolean }> {
  const status = p2pStatusLabel(row);
  const amount = row.amount == null || row.amount === '' ? '—' : formatInr(Number(row.amount));
  return [
    { label: 'PR No.', value: fieldValue(row.request_id || p2pDocumentId(row)) },
    { label: 'Type', value: fieldValue(row.subject) },
    { label: 'Requester', value: fieldValue(row.requested_by) },
    { label: 'Status', value: status, pill: status !== '—' },
    { label: 'Entity', value: fieldValue(row.entity) },
    { label: 'Amount', value: amount },
    { label: 'Created', value: displayWhen(String(row.created_at || '')) },
    { label: 'SLA', value: p2pSlaDisplay(row).primary || '—' },
  ];
}

function stepTone(step: P2pWorkflowStep): { dot: string; text: string } {
  if (step.state === 'done' && /rejected|cancelled|returned/i.test(step.status)) {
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

type P2pTimeline = {
  workflow?: Array<{ name?: string; assignee?: string; status?: string; state?: string }>;
  events?: WorkflowTrailEvent[];
};

export default function P2pWorkflowDialog({ row, onClose }: Props) {
  const [insight, setInsight] = useState<P2pInsight | null>(null);
  const [apiSteps, setApiSteps] = useState<P2pTimeline['workflow'] | null>(null);
  const [events, setEvents] = useState<WorkflowTrailEvent[] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!row || !isP2pPurchaseOrder(row)) {
      setInsight(null);
      setLoading(false);
      return undefined;
    }
    const docId = p2pDocumentId(row);
    if (!docId) return undefined;
    let cancelled = false;
    setLoading(true);
    setInsight(null);
    const timer = window.setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, 20000);
    fetch(`/api/p2p-public/api/po/public/insights/po/${encodeURIComponent(docId)}`, {
      headers: { Accept: 'application/json' },
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json() as Promise<P2pInsight>;
      })
      .then((body) => {
        if (cancelled) return;
        setInsight(body);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setInsight(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [row]);

  useEffect(() => {
    if (!row) return undefined;
    const instanceId = String(row.id || '').trim();
    if (!instanceId) return undefined;
    let cancelled = false;
    setApiSteps(null);
    setEvents(null);
    const params = new URLSearchParams({ environment: 'production' });
    const processId = String(row.process_id || '').trim();
    if (/^[A-Za-z0-9_]+$/.test(processId)) params.set('process_id', processId);
    apiV1Fetch<P2pTimeline>(
      `/dashboard/records/${encodeURIComponent(instanceId)}/timeline?${params.toString()}`,
      { cache: 'no-store' },
      { timeoutMs: 20000 },
    ).then((res) => {
      if (cancelled) return;
      setApiSteps(res.ok && res.data?.workflow?.length ? res.data.workflow : null);
      setEvents(res.ok && res.data?.events?.length ? res.data.events : null);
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
    () => (row ? stampWorkflowTimeline(buildP2pWorkflow(row, insight), row, apiSteps) : []),
    [row, insight, apiSteps],
  );
  const trail = useMemo(() => presentWorkflowTrail(apiSteps, events, steps, row), [apiSteps, events, steps, row]);
  const clock = row ? workflowRequestClock(row) : { opened: '', closed: '', aging: '' };
  const headline = row ? p2pWorkflowHeadline(row, steps) : '';

  if (!row) return null;

  const title = fieldValue(row.request_id || row.subject || 'Document');
  const fields = detailFields(row);

  const dialog = (
    <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto bg-slate-900/35 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label={`Workflow status for ${title}`}>
      <button type="button" className="absolute inset-0" aria-label="Close workflow" onClick={onClose} />
      <div className="relative z-10 w-full max-w-5xl rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,23,42,0.25)]">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-slate-900">{title}</p>
            {row.subject ? <p className="mt-0.5 text-sm text-slate-500">{String(row.subject)}</p> : null}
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
            headlineClassName={/rejected|cancelled|returned/i.test(headline) ? 'text-rose-600' : 'text-[#0F766E]'}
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
