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

export type WorkflowTrailEvent = {
  step?: string;
  actor?: string;
  at?: string | null;
  assigned_to?: string;
  status?: string;
};

export type WorkflowTrailPerson = {
  name: string;
  deadline?: string;
};

export type WorkflowTrailStep = {
  name: string;
  assignee: string;
  /** Every person or role on this step. Finance Validation can list a team and a person. */
  assignees: string[];
  /** Assignees with their own Kissflow deadline, when the progress payload has one. */
  people?: WorkflowTrailPerson[];
  status: string;
  state: 'done' | 'current' | 'upcoming' | 'skipped';
  at?: string;
  /** Kissflow deadline for the current step. */
  deadline?: string;
  /** Kissflow delegation line, such as "A delegated this item to B." */
  note?: string;
  /** IST calendar days from the previous step time, or from the request date. */
  aging?: string;
};

/** Remaining time until a Kissflow deadline, such as "Due in 18h". */
export function workflowDueLabel(deadline: string, now: Date = new Date()): string {
  const end = new Date(deadline).getTime();
  if (!Number.isFinite(end)) return '';
  const diff = end - now.getTime();
  const abs = Math.abs(diff);
  const hours = Math.round(abs / 3_600_000);
  const ahead = diff >= 0;
  if (hours < 1) {
    const mins = Math.max(1, Math.round(abs / 60_000));
    return ahead ? `Due in ${mins}m` : `Overdue ${mins}m`;
  }
  if (hours < 48) return ahead ? `Due in ${hours}h` : `Overdue ${hours}h`;
  const days = Math.round(hours / 24);
  return ahead ? `Due in ${days}d` : `Overdue ${days}d`;
}

function trailState(status: string, state: string): WorkflowTrailStep['state'] {
  if (/skip/i.test(status) || state === 'skipped') return 'skipped';
  if (state === 'current' || /in progress|waiting/i.test(status)) return 'current';
  if (state === 'done' || /complet|approv|submit|reject|withdraw|sent back|return/i.test(status)) return 'done';
  return 'upcoming';
}

function foldStepName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const START_KEYS = new Set(['start', 'requestraised', 'submitted']);
const END_KEYS = new Set(['completed', 'requestcompleted', 'requestrejected', 'requestwithdrawn']);
const HIDDEN_KEYS = new Set(['activityinstance', 'workflowstep']);

function sameStep(left: string, right: string): boolean {
  const a = foldStepName(left);
  const b = foldStepName(right);
  if (!a || !b) return false;
  if (a === b) return true;
  if (START_KEYS.has(a) && START_KEYS.has(b)) return true;
  if (END_KEYS.has(a) && END_KEYS.has(b)) return true;
  return false;
}

function eventForStep(name: string, events: WorkflowTrailEvent[]): { at: string; actor: string; status: string } {
  const matches = events.filter((event) => sameStep(name, String(event.step || '')));
  const timed = matches.filter((event) => String(event.at || '').trim());
  const pick = timed[timed.length - 1] || matches[matches.length - 1];
  return {
    at: String(pick?.at || '').trim(),
    actor: String(pick?.actor || pick?.assigned_to || '').trim(),
    status: String(pick?.status || '').trim(),
  };
}

function uniqueNames(values: Array<string | null | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const name = String(value || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function toTrailStep(
  name: string,
  status: string,
  stateHint: string,
  assigneeHint: string,
  assigneesHint: string[],
  peopleHint: WorkflowTrailPerson[],
  stampedAt: string,
  deadlineHint: string,
  noteHint: string,
  fromEvent: { at: string; actor: string; status: string },
): WorkflowTrailStep | null {
  const cleanName = name.trim();
  if (!cleanName || HIDDEN_KEYS.has(foldStepName(cleanName))) return null;
  const statusText = /skip/i.test(fromEvent.status) ? 'Skipped' : (status.trim() || fromEvent.status || 'Not started');
  const state = trailState(statusText, stateHint);
  const at = state === 'skipped' ? '' : (fromEvent.at || stampedAt);
  const listed = uniqueNames(assigneesHint);
  const assignees = state === 'skipped'
    ? []
    : (listed.length ? listed : uniqueNames([fromEvent.actor, assigneeHint]));
  const people = state === 'skipped'
    ? []
    : peopleHint.filter((person) => person.name.trim());
  const deadline = state === 'current' ? deadlineHint.trim() : '';
  const note = state === 'skipped' ? '' : noteHint.trim();
  return {
    name: cleanName,
    assignee: assignees[0] || '',
    assignees,
    status: state === 'skipped' ? 'Skipped' : statusText,
    state,
    ...(people.length ? { people } : {}),
    ...(at ? { at } : {}),
    ...(deadline ? { deadline } : {}),
    ...(note ? { note } : {}),
  };
}

function applyStepAging(
  steps: WorkflowTrailStep[],
  opened: string,
  closed: string,
  now: Date,
): WorkflowTrailStep[] {
  let previous = opened;
  return steps.map((step) => {
    if (step.state === 'skipped' || step.state === 'upcoming') return step;
    const end = step.at || (step.state === 'current' ? (closed || now) : '');
    if (!end) return step;
    const aging = workflowAgingLabel(previous || opened, end);
    if (step.at) previous = step.at;
    return aging ? { ...step, aging } : step;
  });
}

/**
 * Horizontal workflow stepper. Kissflow's own step status wins, including Skipped.
 * Each step keeps its people, the time, and the IST aging from the previous step.
 * A step that has not started still shows who it is assigned to.
 */
export function presentWorkflowTrail(
  apiSteps: Array<{ name?: string; assignee?: string; assignees?: string[]; people?: WorkflowTrailPerson[]; status?: string; state?: string; at?: string; acted_at?: string; deadline?: string; note?: string }> | null | undefined,
  events: WorkflowTrailEvent[] | null | undefined,
  fallback: Array<{ name: string; assignee?: string; assignees?: string[]; people?: WorkflowTrailPerson[]; status: string; state: string; at?: string; deadline?: string; note?: string }>,
  row?: { created_at?: unknown; expense_date?: unknown; closed_at?: unknown } | null,
): WorkflowTrailStep[] {
  const source = apiSteps && apiSteps.length ? apiSteps : fallback;
  const timeline = events || [];
  const steps = source
    .map((step) => toTrailStep(
      String(step.name || ''),
      String(step.status || ''),
      String(step.state || ''),
      String(step.assignee || ''),
      Array.isArray(step.assignees) ? step.assignees : [],
      Array.isArray(step.people) ? step.people : [],
      String(step.at || step.acted_at || ''),
      String(step.deadline || ''),
      String(step.note || ''),
      eventForStep(String(step.name || ''), timeline),
    ))
    .filter((step): step is WorkflowTrailStep => Boolean(step));

  for (const event of timeline) {
    const name = String(event.step || '').trim();
    if (!name || steps.some((step) => sameStep(step.name, name))) continue;
    const added = toTrailStep(
      name,
      String(event.status || ''),
      '',
      String(event.actor || event.assigned_to || ''),
      [],
      [],
      String(event.at || ''),
      '',
      '',
      {
        at: String(event.at || '').trim(),
        actor: String(event.actor || event.assigned_to || '').trim(),
        status: String(event.status || '').trim(),
      },
    );
    if (added) steps.push(added);
  }
  const opened = String(row?.created_at || row?.expense_date || '').trim();
  const closed = String(row?.closed_at || '').trim();
  return applyStepAging(steps, opened, closed, new Date());
}
