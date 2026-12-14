import type { AppRecordRow } from '@/services/appRecordsApi';

export type WorkflowTimelineApiStep = {
  name?: string;
  at?: string;
  acted_at?: string;
  entered_at?: string;
  completed_at?: string;
};

const IST_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function istDayIndex(value: string | number | Date): number {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return NaN;
  const ymd = IST_DAY.format(date);
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : NaN;
}

/** Calendar days in Asia/Kolkata. Empty when either time is missing. */
export function workflowAgingLabel(from: string | null | undefined, to: string | number | Date | null | undefined): string {
  if (!from || to == null || to === '') return '';
  const start = istDayIndex(from);
  const end = istDayIndex(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '';
  const days = Math.max(0, Math.round((end - start) / 86_400_000));
  if (days === 1) return '1 day';
  return `${days} days`;
}

function pickStepTime(step: WorkflowTimelineApiStep | undefined): string {
  if (!step) return '';
  for (const key of ['acted_at', 'entered_at', 'completed_at', 'at'] as const) {
    const value = String(step[key] || '').trim();
    if (value && !Number.isNaN(new Date(value).getTime())) return value;
  }
  return '';
}

export function workflowRequestClock(row: AppRecordRow, now: Date = new Date()): { opened: string; closed: string; aging: string } {
  const opened = String(row.created_at || row.expense_date || '').trim();
  const closed = String(row.closed_at || '').trim();
  return {
    opened,
    closed,
    aging: workflowAgingLabel(opened, closed || now),
  };
}

/**
 * Adds the request timeline and IST aging onto an existing workflow.
 * A Kissflow step time ages from the previous step time. The current step,
 * when the timeline has no time for it, ages from the request date.
 */
export function stampWorkflowTimeline<T extends { name: string; state: string }>(
  steps: T[],
  row: AppRecordRow,
  apiSteps?: WorkflowTimelineApiStep[] | null,
  now: Date = new Date(),
): Array<T & { at?: string; aging?: string }> {
  const opened = String(row.created_at || row.expense_date || '').trim();
  const closed = String(row.closed_at || '').trim();
  const apiTimeByName = new Map(
    (apiSteps || []).map((step) => [String(step.name || '').trim().toLowerCase(), pickStepTime(step)]),
  );
  return steps.map((step, index) => {
    const apiAt = apiTimeByName.get(step.name.toLowerCase()) || '';
    let at = apiAt;
    let aging = '';
    if (apiAt) {
      let previous = opened;
      for (let i = index - 1; i >= 0; i -= 1) {
        const earlier = apiTimeByName.get(steps[i].name.toLowerCase()) || '';
        if (earlier) {
          previous = earlier;
          break;
        }
      }
      aging = workflowAgingLabel(previous, apiAt);
    } else if (index === 0 && opened) {
      at = opened;
      if (step.state === 'current') aging = workflowAgingLabel(opened, closed || now);
    } else if (step.state === 'current' && opened) {
      aging = workflowAgingLabel(opened, closed || now);
    } else if (/^completed$/i.test(step.name) && step.state === 'done' && closed) {
      at = closed;
      aging = workflowAgingLabel(opened, closed);
    }
    return {
      ...step,
      ...(at ? { at } : {}),
      ...(aging ? { aging } : {}),
    };
  });
}
