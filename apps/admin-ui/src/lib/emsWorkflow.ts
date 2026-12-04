import type { AppRecordRow } from '@/services/appRecordsApi';
import { assignedRecordLabel } from '@/lib/appDashboardClientFilter';

export type EmsWorkflowState = 'done' | 'current' | 'upcoming';

export type EmsWorkflowStep = {
  name: string;
  assignee: string;
  status: string;
  state: EmsWorkflowState;
};

/** Kissflow Expense Management path, in form order. REFEX is a group, not a step. */
const EMS_STEPS = [
  'Start',
  'L1 Manager Approval',
  'HOD',
  'Finance Validation',
  'Treasury Manager',
  'Treasury Executive',
  'Completed',
];

const STATUS_STEP = /^(inprogress|in progress|open|pending|draft|completed|rejected|withdrawn|closed|done)$/i;

function cleanStep(value: unknown): string {
  const text = String(value || '').trim();
  if (!text || text === '—' || STATUS_STEP.test(text)) return '';
  return text;
}

function outcomeOf(row: AppRecordRow): 'completed' | 'rejected' | 'withdrawn' | 'open' {
  const status = String(row.status || row.status_raw || row.current_step || '').toLowerCase();
  if (/reject/.test(status)) return 'rejected';
  if (/withdraw/.test(status)) return 'withdrawn';
  if (/closed|completed|done/.test(status)) return 'completed';
  return 'open';
}

export function emsWorkflowPercent(steps: EmsWorkflowStep[]): number {
  if (!steps.length) return 0;
  const done = steps.filter((step) => step.state === 'done').length;
  return Math.round((done / steps.length) * 100);
}

export function emsWorkflowHeadline(row: AppRecordRow, steps: EmsWorkflowStep[]): string {
  const outcome = outcomeOf(row);
  if (outcome === 'rejected') return 'Rejected';
  if (outcome === 'withdrawn') return 'Withdrawn';
  return `${emsWorkflowPercent(steps)}% complete`;
}

/**
 * Horizontal workflow for one expense claim.
 * Live Kissflow steps win when the timeline API returns them; otherwise the
 * claim path follows the form: Start → L1 Manager Approval → HOD → Finance Validation → Treasury Manager → Treasury Executive → Completed.
 */
export function buildEmsWorkflow(
  row: AppRecordRow,
  apiSteps?: Array<{ name?: string; assignee?: string; status?: string; state?: string }> | null,
): EmsWorkflowStep[] {
  const fromApi = (apiSteps || [])
    .map((step) => ({
      name: String(step.name || '').trim(),
      assignee: String(step.assignee || '').trim(),
    }))
    .filter((step) => step.name && !/^workflow step$/i.test(step.name) && !/^refex$/i.test(step.name));
  const outcome = outcomeOf(row);
  const names = fromApi.length >= 3 ? fromApi.map((step) => step.name) : [...EMS_STEPS];
  if (outcome === 'rejected' || outcome === 'withdrawn') {
    const label = outcome === 'withdrawn' ? 'Withdrawn' : 'Rejected';
    const endAt = names.findIndex((name) => name.toLowerCase() === 'completed');
    if (endAt >= 0) names.splice(endAt, 1, label);
    else if (!names.some((name) => name.toLowerCase() === label.toLowerCase())) names.push(label);
  }
  const current = cleanStep(row.current_step);
  if (current && !names.some((name) => name.toLowerCase() === current.toLowerCase())) {
    const endAt = names.findIndex((name) => /completed|rejected|withdrawn/i.test(name));
    names.splice(endAt >= 0 ? endAt : names.length, 0, current);
  }
  const assigneeByName = new Map(fromApi.map((step) => [step.name.toLowerCase(), step.assignee]));

  const finished = outcome === 'completed';
  const stopped = outcome === 'rejected' || outcome === 'withdrawn';
  let currentIdx = current
    ? names.findIndex((name) => name.toLowerCase() === current.toLowerCase())
    : -1;
  if (finished) currentIdx = names.length;
  else if (stopped && !current) currentIdx = 0;
  else if (currentIdx < 0) currentIdx = 1;

  const requestor = String(row.requested_by || '').trim();
  const ownerLabel = assignedRecordLabel(row);
  const owner = ownerLabel && ownerLabel !== '—' ? ownerLabel : '';

  return names.map((name, index) => {
    let state: EmsWorkflowState = 'upcoming';
    let stepStatus = 'Not started';
    const lower = name.toLowerCase();
    if ((stopped && !current && index === 0) || finished || index < currentIdx) {
      state = 'done';
      stepStatus = lower === 'rejected' ? 'Rejected' : lower === 'withdrawn' ? 'Withdrawn' : 'Completed';
    } else if (stopped && !current) {
      state = 'upcoming';
      stepStatus = lower === 'rejected' ? 'Rejected' : lower === 'withdrawn' ? 'Withdrawn' : 'Not started';
    } else if (index === currentIdx) {
      state = 'current';
      stepStatus = 'In progress';
    }
    const named = assigneeByName.get(lower) || '';
    const who = named
      || (lower === 'start' ? requestor : '')
      || (lower === 'in progress' || state === 'current' ? owner : '')
      || (finished && index === names.length - 1 ? owner || requestor : '');
    return { name, assignee: who, status: stepStatus, state };
  });
}
