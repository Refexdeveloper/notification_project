import type { AppRecordRow } from '@/services/appRecordsApi';
import { itsmHumanName } from '@/lib/itsmRecordDisplay';

export type ItsmWorkflowState = 'done' | 'current' | 'upcoming' | 'skipped';

export type ItsmWorkflowStep = {
  name: string;
  assignee: string;
  status: string;
  state: ItsmWorkflowState;
};

/** Kissflow IT Helpdesk path, in form order. Gate steps stay skipped unless the ticket is on them. */
const ITSM_STEPS = [
  'Start',
  'L1 Approval',
  'L2 Approval',
  'IT Manager Approval',
  'IT Head Approval',
  'IT Tech',
  'IT Tech Support',
  'Goto-IT Tech Support',
  'Dependency Assignee',
];

const GATE_STEPS = new Set([
  'l1 approval',
  'l2 approval',
  'it manager approval',
  'it head approval',
  'it tech',
  'goto-it tech support',
  'dependency assignee',
]);

const STATUS_STEP = /^(inprogress|in progress|open|pending|draft|completed|rejected|withdrawn|closed|done|onhold|on hold)$/i;

function cleanStep(value: unknown): string {
  const text = String(value || '').trim();
  if (!text || text === '—' || STATUS_STEP.test(text)) return '';
  return text;
}

function pendingStage(row: AppRecordRow): string {
  const named = cleanStep(row.current_step);
  if (named) return named;
  const token = String(row.form_status || '').toLowerCase().replace(/[\s_-]+/g, '');
  if (token === 'pendingwithvendor' || token === 'pendingvendor') return 'Pending with Vendor';
  if (token === 'pendingwithemployee' || token === 'pendingemployee' || token === 'pendingwithuser') return 'Pending with Employee';
  if (token === 'onhold' || token === 'hold') return 'On hold';
  return '';
}

function outcomeOf(row: AppRecordRow): 'rejected' | 'withdrawn' | 'completed' | 'open' {
  const status = String(row.status || row.status_raw || '').toLowerCase();
  if (/reject/.test(status)) return 'rejected';
  if (/withdraw/.test(status)) return 'withdrawn';
  if (/closed|completed|done/.test(status)) return 'completed';
  return 'open';
}

export function itsmWorkflowPercent(steps: ItsmWorkflowStep[]): number {
  if (!steps.length) return 0;
  const done = steps.filter((step) => step.state === 'done' || step.state === 'skipped').length;
  return Math.round((done / steps.length) * 100);
}

export function itsmWorkflowHeadline(row: AppRecordRow, steps: ItsmWorkflowStep[]): string {
  const outcome = outcomeOf(row);
  if (outcome === 'rejected') return 'Rejected';
  if (outcome === 'withdrawn') return 'Withdrawn';
  return `${itsmWorkflowPercent(steps)}% complete`;
}

/**
 * Horizontal workflow for one helpdesk ticket.
 * Live Kissflow steps win when the timeline API returns them. Otherwise the
 * ticket path is Start, the approval gates, IT Tech, IT Tech Support, Goto-IT Tech Support, and Dependency Assignee.
 */
export function buildItsmWorkflow(
  row: AppRecordRow,
  apiSteps?: Array<{ name?: string; assignee?: string }> | null,
): ItsmWorkflowStep[] {
  const fromApi = (apiSteps || [])
    .map((step) => ({
      name: String(step.name || '').trim(),
      assignee: String(step.assignee || '').trim(),
    }))
    .filter((step) => step.name && !/^workflow step$/i.test(step.name) && !STATUS_STEP.test(step.name));
  const usingTemplate = fromApi.length < 3;
  const names = usingTemplate ? [...ITSM_STEPS] : fromApi.map((step) => step.name);
  const stage = pendingStage(row);
  if (stage && !names.some((name) => name.toLowerCase() === stage.toLowerCase())) {
    const tech = names.findIndex((name) => name.toLowerCase() === 'it tech support');
    names.splice(tech >= 0 ? tech + 1 : names.length, 0, stage);
  }
  const assigneeByName = new Map(fromApi.map((step) => [step.name.toLowerCase(), step.assignee]));

  const outcome = outcomeOf(row);
  if (outcome === 'rejected' || outcome === 'withdrawn') {
    const label = outcome === 'withdrawn' ? 'Withdrawn' : 'Rejected';
    if (!names.some((name) => name.toLowerCase() === label.toLowerCase())) names.push(label);
  }

  const finished = outcome !== 'open';
  let currentIdx = stage
    ? names.findIndex((name) => name.toLowerCase() === stage.toLowerCase())
    : names.findIndex((name) => name.toLowerCase() === 'it tech support');
  if (currentIdx < 0) currentIdx = Math.min(1, names.length - 1);

  const requestor = String(row.requested_by || '').trim();
  const owner = itsmHumanName(row);

  return names.map((name, index) => {
    let state: ItsmWorkflowState = 'upcoming';
    let status = 'Not started';
    const lower = name.toLowerCase();
    const gate = usingTemplate && GATE_STEPS.has(lower);
    if (index === currentIdx) {
      state = finished ? 'done' : 'current';
      status = outcome === 'rejected' ? 'Rejected' : outcome === 'withdrawn' ? 'Withdrawn' : finished ? 'Completed' : 'In progress';
    } else if (index < currentIdx || finished) {
      if (gate) {
        state = 'skipped';
        status = 'Skipped';
      } else {
        state = 'done';
        status = 'Completed';
      }
    }
    const starter = requestor && requestor !== '—' ? requestor : '';
    const who = assigneeByName.get(lower)
      || (lower === 'start' ? starter : '')
      || (state === 'current' || (state === 'done' && lower === 'it tech support') ? owner : '');
    return { name, assignee: who, status, state };
  });
}
