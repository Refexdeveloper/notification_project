import type { AppRecordRow } from '@/services/appRecordsApi';
import { assignedRecordLabel } from '@/lib/appDashboardClientFilter';

export type SolarWorkflowState = 'done' | 'current' | 'upcoming';

export type SolarWorkflowStep = {
  name: string;
  assignee: string;
  status: string;
  state: SolarWorkflowState;
};

/**
 * Technician reimbursement path.
 * Kissflow path includes HO Confirmation between HO Review and VP Approval.
 * BU Approval onward is finance. Finance Validation sits before Finance Processing.
 */
const SOLAR_STEPS = [
  'Start',
  'HO Review',
  'HO Confirmation',
  'VP Approval',
  'BU Approval',
  'Finance Validation',
  'Finance Processing',
  'Completed',
];

const STATUS_STEP = /^(inprogress|in progress|open|pending|draft|completed|rejected|withdrawn|closed|done)$/i;

function cleanStep(value: unknown): string {
  const text = String(value || '').trim();
  if (!text || text === '—' || STATUS_STEP.test(text)) return '';
  return text;
}

function stepKey(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function sameStep(left: string, right: string): boolean {
  const a = stepKey(left);
  const b = stepKey(right);
  if (!a || !b) return false;
  if (a === b) return true;
  if ((a === 'bu approval' && b === 'bu approver') || (a === 'bu approver' && b === 'bu approval')) return true;
  return false;
}

function outcomeOf(row: AppRecordRow): 'rejected' | 'withdrawn' | 'completed' | 'open' {
  const status = String(row.status || row.status_raw || '').toLowerCase();
  if (/reject/.test(status)) return 'rejected';
  if (/withdraw/.test(status)) return 'withdrawn';
  if (/closed|completed|done/.test(status)) return 'completed';
  return 'open';
}

function indexOfStep(names: string[], step: string): number {
  return names.findIndex((name) => sameStep(name, step));
}

export function solarWorkflowPercent(steps: SolarWorkflowStep[]): number {
  if (!steps.length) return 0;
  const done = steps.filter((step) => step.state === 'done').length;
  return Math.round((done / steps.length) * 100);
}

export function solarWorkflowHeadline(row: AppRecordRow, steps: SolarWorkflowStep[]): string {
  const outcome = outcomeOf(row);
  if (outcome === 'rejected') return 'Rejected';
  if (outcome === 'withdrawn') return 'Withdrawn';
  return `${solarWorkflowPercent(steps)}% complete`;
}

function paint(
  names: string[],
  currentIdx: number,
  finished: boolean,
  terminalStatus: string,
  requestor: string,
  owner: string,
): SolarWorkflowStep[] {
  return names.map((name, index) => {
    let state: SolarWorkflowState = 'upcoming';
    let status = 'Not started';
    if (finished || index < currentIdx) {
      state = 'done';
      status = index === names.length - 1 && terminalStatus ? terminalStatus : 'Completed';
    } else if (index === currentIdx) {
      state = 'current';
      status = 'In progress';
    }
    const assignee = index === 0
      ? requestor
      : (state === 'current' || (finished && index === names.length - 1) ? owner : '');
    return { name, assignee, status, state };
  });
}

/**
 * Horizontal workflow for one solar expense request.
 * Live Kissflow steps win when the timeline API returns them; otherwise the
 * request sits on Start → HO Review → HO Confirmation → VP Approval → BU Approval → Finance Validation → Finance Processing → Completed.
 */
export function buildSolarWorkflow(
  row: AppRecordRow,
  apiSteps?: Array<{ name?: string; assignee?: string }> | null,
): SolarWorkflowStep[] {
  const fromApi = (apiSteps || [])
    .map((step) => String(step.name || '').trim())
    .filter((name) => name && !/^workflow step$/i.test(name) && !STATUS_STEP.test(name));
  const names = fromApi.length >= 3 ? [...fromApi] : [...SOLAR_STEPS];
  const current = cleanStep(row.current_step);
  if (current && indexOfStep(names, current) < 0) {
    const endAt = names.findIndex((name) => sameStep(name, 'Completed'));
    names.splice(endAt >= 0 ? endAt : names.length, 0, current);
  }

  const outcome = outcomeOf(row);
  const requestor = String(row.requested_by || '').trim();
  const ownerLabel = assignedRecordLabel(row);
  const owner = ownerLabel && ownerLabel !== '—' ? ownerLabel : '';
  const knownIdx = current ? indexOfStep(names, current) : -1;

  if (outcome === 'rejected' || outcome === 'withdrawn') {
    const label = outcome === 'withdrawn' ? 'Withdrawn' : 'Rejected';
    const stop = knownIdx >= 0 ? knownIdx : 0;
    const kept = names.slice(0, stop + 1);
    if (knownIdx < 0) kept.push(label);
    return paint(kept, kept.length, true, label, requestor, owner);
  }

  if (outcome === 'completed') {
    return paint(names, names.length, true, 'Completed', requestor, owner);
  }

  const currentIdx = knownIdx >= 0 ? knownIdx : 0;
  return paint(names, currentIdx, false, '', requestor, owner);
}
