import type { AppRecordRow } from '@/services/appRecordsApi';
import { assignedRecordLabel } from '@/lib/appDashboardClientFilter';

export type PmWorkflowState = 'done' | 'current' | 'upcoming' | 'skipped';

export type PmWorkflowStep = {
  name: string;
  assignee: string;
  status: string;
  state: PmWorkflowState;
};

/** Kissflow project path, in form order. App Support is skipped unless the task is on that step. */
const PM_TASK_STEPS = [
  'Start',
  'App Support',
  'Update Status / Revise',
  'Goto-Open',
  'Completed',
];

const STATUS_STEP = /^(inprogress|in progress|open|pending|draft|completed|rejected|withdrawn|closed|done)$/i;

function cleanStep(value: unknown): string {
  const text = String(value || '').trim();
  if (!text || text === '—' || STATUS_STEP.test(text)) return '';
  return text;
}

export function pmWorkflowPercent(steps: PmWorkflowStep[]): number {
  if (!steps.length) return 0;
  const done = steps.filter((step) => step.state === 'done' || step.state === 'skipped').length;
  return Math.round((done / steps.length) * 100);
}

/**
 * Horizontal workflow for one project task.
 * Live Kissflow steps win when the timeline API returns them; otherwise the
 * task path is Start → App Support → Update Status / Revise → Goto-Open → Completed.
 */
export function buildPmWorkflow(
  row: AppRecordRow,
  apiSteps?: Array<{ name?: string; assignee?: string; status?: string; state?: string }> | null,
): PmWorkflowStep[] {
  const fromApi = (apiSteps || [])
    .map((step) => ({
      name: String(step.name || '').trim(),
      assignee: String(step.assignee || '').trim(),
    }))
    .filter((step) => step.name && !/^workflow step$/i.test(step.name));
  const names = fromApi.length >= 3 ? fromApi.map((step) => step.name) : [...PM_TASK_STEPS];
  const current = cleanStep(row.current_step);
  if (current && !names.some((name) => name.toLowerCase() === current.toLowerCase())) {
    const completedAt = names.findIndex((name) => name.toLowerCase() === 'completed');
    names.splice(completedAt >= 0 ? completedAt : names.length, 0, current);
  }
  const assigneeByName = new Map(fromApi.map((step) => [step.name.toLowerCase(), step.assignee]));

  const status = String(row.status || row.status_raw || '').toLowerCase();
  const finished = /closed|completed|rejected|withdrawn/.test(status);
  const reviseIdx = names.findIndex((name) => name.toLowerCase() === 'update status / revise');
  const appSupportIdx = names.findIndex((name) => name.toLowerCase() === 'app support');
  let currentIdx = -1;
  if (current) {
    currentIdx = names.findIndex((name) => name.toLowerCase() === current.toLowerCase());
  }
  if (finished) currentIdx = names.length;
  else if (currentIdx < 0) currentIdx = reviseIdx >= 0 ? reviseIdx : 1;
  const skipAppSupport = appSupportIdx >= 0 && currentIdx !== appSupportIdx;

  const requestor = String(row.requested_by || '').trim();
  const ownerLabel = assignedRecordLabel(row);
  const owner = ownerLabel && ownerLabel !== '—' ? ownerLabel : '';

  return names.map((name, index) => {
    let state: PmWorkflowState = 'upcoming';
    let stepStatus = 'Not started';
    if (skipAppSupport && index === appSupportIdx) {
      state = 'skipped';
      stepStatus = 'Skipped';
    } else if (finished || index < currentIdx) {
      state = 'done';
      stepStatus = 'Completed';
    } else if (index === currentIdx) {
      state = 'current';
      stepStatus = 'In progress';
    }
    const lower = name.toLowerCase();
    const named = assigneeByName.get(lower) || '';
    const who = named
      || (lower === 'start' ? requestor : '')
      || (state === 'current' ? owner : '')
      || (lower === 'completed' && finished ? owner || requestor : '');
    return { name, assignee: who, status: stepStatus, state };
  });
}
