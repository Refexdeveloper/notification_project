import type { AppRecordRow } from '@/services/appRecordsApi';
import { isTravelAdvanceProcess, isTravelExpenseProcess } from '@/lib/travelRecordDisplay';
import { stampWorkflowTimeline, workflowAgingLabel, type WorkflowTimelineApiStep } from '@/lib/workflowTimeline';

export const travelAgingLabel = workflowAgingLabel;

export type TravelWorkflowState = 'done' | 'current' | 'upcoming';

export type TravelWorkflowApiStep = WorkflowTimelineApiStep & {
  assignee?: string;
  status?: string;
  state?: string;
};

export type TravelWorkflowStep = {
  name: string;
  assignee: string;
  status: string;
  state: TravelWorkflowState;
  /** When this step was reached, when the request was raised, or when it closed. */
  at?: string;
  /** IST calendar days from the previous known time, or from the request date for the current step. */
  aging?: string;
};

/** Kissflow Travel Booking path, in form order. Assignees stay on the request, not this list. */
const TRAVEL_BOOKING_STEPS = [
  'Start',
  'Travel Desk - Shares Booking Options',
  'Employee - Confirmation of Booking Option',
  'Manager - Cost Approval',
  'Travel Desk Suggestion',
  'Manager Confirmation',
  'Completed',
];

/** Kissflow Travel Expense path shown on the request form. */
const TRAVEL_EXPENSE_STEPS = [
  'Start',
  'L1 Manager Approval',
  'Venwind Validation',
  'Management Approval',
  'Finance Approver',
  'Advance Settlement',
  'Treasury Execution',
  'Completed',
];

const STATUS_STEP = /^(inprogress|in progress|open|pending|draft|completed|rejected|withdrawn|closed|done)$/i;

export function kissflowTravelProcessId(row: AppRecordRow): string {
  const pid = String(row.process_id || '').trim();
  if (/^[A-Za-z0-9_]+$/.test(pid) && pid.includes('_')) return pid;
  if (isTravelAdvanceProcess(pid)) return 'Advance_Payment_Request_Process_A01';
  if (isTravelExpenseProcess(pid)) return 'Expense_Management_A03';
  return 'Travel_Management_A02';
}

function cleanStep(value: unknown): string {
  const text = String(value || '').trim();
  if (!text || text === '—' || STATUS_STEP.test(text)) return '';
  return text;
}

function templateFor(row: AppRecordRow): string[] | null {
  if (isTravelExpenseProcess(row.process_id) || kissflowTravelProcessId(row) === 'Expense_Management_A03') {
    return TRAVEL_EXPENSE_STEPS;
  }
  if (isTravelAdvanceProcess(row.process_id)) return null;
  return [...TRAVEL_BOOKING_STEPS];
}

function fallbackNames(row: AppRecordRow): string[] {
  const current = cleanStep(row.current_step);
  const names = ['Start'];
  if (current && current.toLowerCase() !== 'start') names.push(current);
  names.push('Completed');
  return names;
}

export function travelWorkflowPercent(steps: TravelWorkflowStep[]): number {
  if (!steps.length) return 0;
  const done = steps.filter((step) => step.state === 'done').length;
  return Math.round((done / steps.length) * 100);
}

function outcomeOf(row: AppRecordRow): 'rejected' | 'withdrawn' | 'completed' | 'open' {
  const status = String(row.status || row.status_raw || '').toLowerCase();
  if (/reject/.test(status)) return 'rejected';
  if (/withdraw/.test(status)) return 'withdrawn';
  if (/closed|completed|done/.test(status)) return 'completed';
  return 'open';
}

export function travelWorkflowHeadline(row: AppRecordRow, steps: TravelWorkflowStep[]): string {
  const outcome = outcomeOf(row);
  if (outcome === 'rejected') return 'Rejected';
  if (outcome === 'withdrawn') return 'Withdrawn';
  if (outcome === 'open' && !cleanStep(row.current_step)) return 'In progress';
  return `${travelWorkflowPercent(steps)}% complete`;
}

/**
 * Horizontal workflow for one travel request.
 * Live Kissflow steps win when the timeline API returns them; otherwise the
 * expense path matches the application form, and other processes use Start → current step → Completed.
 */
export function buildTravelWorkflow(
  row: AppRecordRow,
  apiSteps?: TravelWorkflowApiStep[] | null,
  now: Date = new Date(),
): TravelWorkflowStep[] {
  const fromApi = (apiSteps || [])
    .map((step) => ({
      name: String(step.name || '').trim(),
      assignee: String(step.assignee || '').trim(),
    }))
    .filter((step) => step.name && !/^workflow step$/i.test(step.name));
  const names = fromApi.length >= 3
    ? fromApi.map((step) => step.name)
    : [...(templateFor(row) || fallbackNames(row))];
  const current = cleanStep(row.current_step);
  if (current && !names.some((name) => name.toLowerCase() === current.toLowerCase())) {
    const completedAt = names.findIndex((name) => name.toLowerCase() === 'completed');
    names.splice(completedAt >= 0 ? completedAt : names.length, 0, current);
  }
  const assigneeByName = new Map(fromApi.map((step) => [step.name.toLowerCase(), step.assignee]));

  const outcome = outcomeOf(row);
  const draft = outcome === 'open' && /draft/.test(String(row.status || row.status_raw || row.current_step || ''));
  if ((outcome === 'rejected' || outcome === 'withdrawn') && !current && names.length <= 3) {
    const label = outcome === 'withdrawn' ? 'Withdrawn' : 'Rejected';
    names.splice(0, names.length, 'Start', label);
  } else if ((outcome === 'rejected' || outcome === 'withdrawn') && current) {
    const label = outcome === 'withdrawn' ? 'Withdrawn' : 'Rejected';
    const at = names.findIndex((name) => name.toLowerCase() === current.toLowerCase());
    const kept = names.slice(0, (at >= 0 ? at : 0) + 1);
    if (kept[kept.length - 1]?.toLowerCase() !== label.toLowerCase()) kept.push(label);
    names.splice(0, names.length, ...kept);
  } else if (outcome === 'rejected' || outcome === 'withdrawn') {
    const label = outcome === 'withdrawn' ? 'Withdrawn' : 'Rejected';
    const endAt = names.findIndex((name) => name.toLowerCase() === 'completed');
    if (endAt >= 0) names.splice(endAt, 1, label);
  }
  const stopped = (outcome === 'rejected' || outcome === 'withdrawn') && !current && names.length > 3;
  const finished = outcome !== 'open' && !stopped;
  let currentIdx = current
    ? names.findIndex((name) => name.toLowerCase() === current.toLowerCase())
    : -1;
  const openAtFirstApproval = outcome === 'open' && !current && !draft && names.length > 2;
  if (finished) currentIdx = names.length;
  else if (draft || stopped) currentIdx = 0;
  else if (openAtFirstApproval) currentIdx = 1;
  else if (currentIdx < 0) currentIdx = 0;
  const submitted = outcome === 'open' && !current && !openAtFirstApproval && !draft;

  const requestor = String(row.requested_by || '').trim();
  const assignee = String(row.assigned_to || '').trim();

  const plain = names.map((name, index) => {
    let state: TravelWorkflowState = 'upcoming';
    let stepStatus = 'Not started';
    if (draft && index === 0) {
      state = 'current';
      stepStatus = 'Draft';
    } else if (stopped && index === 0) {
      state = 'done';
      stepStatus = 'Completed';
    } else if (stopped) {
      state = 'upcoming';
      stepStatus = /rejected|withdrawn/i.test(name) ? name : 'Not started';
    } else if (submitted && index === 0) {
      state = 'done';
      stepStatus = 'Completed';
    } else if (finished || index < currentIdx) {
      state = 'done';
      stepStatus = /rejected|withdrawn/i.test(name) ? name : 'Completed';
    } else if (index === currentIdx && currentIdx > 0) {
      state = 'current';
      stepStatus = 'In progress';
    } else if (index === currentIdx && current && current.toLowerCase() !== 'start') {
      state = 'current';
      stepStatus = 'In progress';
    }
    const named = assigneeByName.get(name.toLowerCase()) || '';
    const who = named
      || (index === 0 ? requestor : '')
      || (state === 'current' ? assignee : '')
      || (name.toLowerCase() === 'completed' && finished ? requestor : '');
    return {
      name,
      assignee: who,
      status: stepStatus,
      state,
    };
  });
  return stampWorkflowTimeline(plain, row, apiSteps, now);
}
