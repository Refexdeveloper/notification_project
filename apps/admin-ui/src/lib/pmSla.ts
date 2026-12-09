import type { AppRecordColumn, AppRecordRow } from '@/services/appRecordsApi';

/** Project Management Records columns. SLA uses the Kissflow due date as an IST calendar day. */
export const PM_DASH_COLUMNS: AppRecordColumn[] = [
  { id: 'request_id', label: 'Task ID' },
  { id: 'subject', label: 'Task' },
  { id: 'requested_by', label: 'Owner' },
  { id: 'assigned_to', label: 'Assigned to' },
  { id: 'status', label: 'Status' },
  { id: 'sla', label: 'SLA' },
  { id: 'created_at', label: 'Created' },
];

export const PM_SLA_FILTER_OPTIONS = [
  'Breached',
  'Due today',
  'On track',
  'Completed late',
  'Completed on time',
  'No due date',
  'No completion date',
] as const;

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type PmSlaState = 'breached' | 'due_today' | 'at_risk' | 'ok' | 'late' | 'none' | 'excluded';

export type PmSlaSlice = {
  breached_open: number;
  breached_closed_late: number;
  breached_total: number;
  due_today: number;
  at_risk: number;
  no_due_date: number;
  open: number;
  ageing: { d1_7: number; d8_30: number; d31_90: number; d90_plus: number };
  bot_assigned: number;
  bot_breached: number;
  excluded: number;
};

export type PmSlaReport = {
  tasks: PmSlaSlice;
  subtasks: PmSlaSlice;
  projects: { overdue: number; total: number };
  exclude_bot: boolean;
  completion_date_synced: boolean;
  late_note: string;
};

function toMs(value: unknown): number {
  if (value == null || value === '') return NaN;
  if (typeof value === 'number') {
    if (value > 1e12) return value;
    if (value > 1e9) return value * 1000;
    return NaN;
  }
  if (typeof value === 'object') {
    const obj = value as { v?: unknown; dv?: unknown; Value?: unknown };
    return toMs(obj.v ?? obj.dv ?? obj.Value);
  }
  const ms = Date.parse(String(value).trim());
  return Number.isFinite(ms) ? ms : NaN;
}

function istYmd(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function ymdAddDays(ymd: string, days: number): string {
  const base = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(base)) return '';
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10);
}

function ymdDiffDays(later: string, earlier: string): number {
  const a = Date.parse(`${later}T00:00:00Z`);
  const b = Date.parse(`${earlier}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  return Math.round((a - b) / DAY_MS);
}

function statusBucket(row: AppRecordRow): 'open' | 'closed' | 'rejected' {
  const s = String(row.status || row.status_raw || '').toLowerCase();
  if (/reject|withdraw|cancel/.test(s)) return 'rejected';
  if (s === 'closed' || s === 'completed' || s === 'complete' || s === 'done' || s.includes('complet')) {
    return 'closed';
  }
  return 'open';
}

function dueMs(row: AppRecordRow): number {
  return toMs(
    row.expected_at
      ?? row.end_date
      ?? row.End_Date
      ?? row.fetch_End_date
      ?? row.deadline
      ?? row.sla_deadline,
  );
}

function closedMs(row: AppRecordRow): number {
  return toMs(row.closed_at ?? row.completed_at ?? row._completed_at);
}

export function isPmBotOrTestTask(row: AppRecordRow): boolean {
  const assigned = String(row.assigned_to || '').trim().toLowerCase();
  const subject = String(row.subject || '').toLowerCase();
  if (assigned === 'bot') return true;
  if (subject.includes('postman task')) return true;
  if (/(^|[^a-z])test([^a-z]|$)/.test(subject)) return true;
  return false;
}

export function classifyPmSla(row: AppRecordRow, nowMs: number = Date.now()): {
  label: string;
  state: PmSlaState;
  reason: string;
  dueYmd: string;
} {
  const bucket = statusBucket(row);
  if (bucket === 'rejected') return { label: '', state: 'excluded', reason: 'rejected', dueYmd: '' };
  const due = dueMs(row);
  const today = istYmd(nowMs);
  if (!Number.isFinite(due)) {
    return { label: 'No due date', state: 'none', reason: 'no_due_date', dueYmd: '' };
  }
  const dueYmd = istYmd(due);
  if (bucket === 'closed') {
    const closed = closedMs(row);
    if (!Number.isFinite(closed)) {
      return { label: 'No completion date', state: 'none', reason: 'closed_untracked', dueYmd };
    }
    if (istYmd(closed) > dueYmd) {
      return { label: 'Completed late', state: 'late', reason: 'closed_late', dueYmd };
    }
    return { label: 'Completed on time', state: 'ok', reason: 'closed_on_time', dueYmd };
  }
  if (dueYmd < today) return { label: 'Breached', state: 'breached', reason: 'open_past', dueYmd };
  if (dueYmd === today) return { label: 'Due today', state: 'due_today', reason: 'due_today', dueYmd };
  if (dueYmd <= ymdAddDays(today, 3)) return { label: 'On track', state: 'at_risk', reason: 'at_risk', dueYmd };
  return { label: 'On track', state: 'ok', reason: 'on_track', dueYmd };
}

export function isPmSlaBreached(
  row: AppRecordRow,
  nowMs: number = Date.now(),
  opts: { excludeBot?: boolean } = {},
): boolean {
  if (opts.excludeBot && isPmBotOrTestTask(row)) return false;
  const reason = classifyPmSla(row, nowMs).reason;
  return reason === 'open_past' || reason === 'closed_late';
}

function emptySlice(): PmSlaSlice {
  return {
    breached_open: 0,
    breached_closed_late: 0,
    breached_total: 0,
    due_today: 0,
    at_risk: 0,
    no_due_date: 0,
    open: 0,
    ageing: { d1_7: 0, d8_30: 0, d31_90: 0, d90_plus: 0 },
    bot_assigned: 0,
    bot_breached: 0,
    excluded: 0,
  };
}

function isTaskProcess(processId: string): boolean {
  return /project_sub_task/i.test(processId);
}

function isSubtaskProcess(processId: string): boolean {
  return /sub_task_process/i.test(processId) && !/project_sub_task/i.test(processId);
}

export function countPmSla(
  rows: AppRecordRow[],
  opts: { nowMs?: number; excludeBot?: boolean } = {},
): PmSlaReport {
  const nowMs = opts.nowMs ?? Date.now();
  const tasks = emptySlice();
  const subtasks = emptySlice();
  const projectIds = new Set<string>();
  const overdue = new Set<string>();
  let completionDateSynced = false;
  const today = istYmd(nowMs);

  for (const row of rows || []) {
    const pid = String(row.process_id || '');
    const task = isTaskProcess(pid);
    const sub = isSubtaskProcess(pid);
    if (!task && !sub) continue;
    const slice = task ? tasks : subtasks;
    const bucket = statusBucket(row);
    const bot = isPmBotOrTestTask(row);
    if (bot && bucket === 'open') slice.bot_assigned += 1;
    if (bucket === 'closed' && Number.isFinite(closedMs(row))) completionDateSynced = true;
    const cls = classifyPmSla(row, nowMs);
    if (bot && cls.reason === 'open_past') slice.bot_breached += 1;
    if (opts.excludeBot && bot) {
      slice.excluded += 1;
      continue;
    }
    if (bucket === 'open') slice.open += 1;
    if (cls.reason === 'open_past') {
      slice.breached_open += 1;
      const days = ymdDiffDays(today, cls.dueYmd);
      if (days <= 7) slice.ageing.d1_7 += 1;
      else if (days <= 30) slice.ageing.d8_30 += 1;
      else if (days <= 90) slice.ageing.d31_90 += 1;
      else slice.ageing.d90_plus += 1;
    } else if (cls.reason === 'closed_late') slice.breached_closed_late += 1;
    else if (cls.reason === 'due_today') slice.due_today += 1;
    else if (cls.reason === 'at_risk') slice.at_risk += 1;
    else if (cls.reason === 'no_due_date' && bucket === 'open') slice.no_due_date += 1;
    if (task) {
      const key = String(row.project_id || row.project_key || '').trim();
      if (key) {
        projectIds.add(key);
        if (cls.reason === 'open_past' && !/^individual task$/i.test(key)) overdue.add(key);
      }
    }
  }

  tasks.breached_total = tasks.breached_open + tasks.breached_closed_late;
  subtasks.breached_total = subtasks.breached_open + subtasks.breached_closed_late;
  return {
    tasks,
    subtasks,
    projects: { overdue: overdue.size, total: projectIds.size },
    exclude_bot: Boolean(opts.excludeBot),
    completion_date_synced: completionDateSynced,
    late_note: completionDateSynced ? '' : 'Late completions not tracked (completion date not synced)',
  };
}

export function countPmTaskSlaBreached(rows: AppRecordRow[], nowMs: number = Date.now()): number {
  return countPmSla(rows, { nowMs }).tasks.breached_total;
}

function breachedDaysLabel(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return 'Breached · today';
  return `Breached · ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function pmSlaDisplay(row: AppRecordRow, nowMs: number = Date.now()): {
  primary: string;
  sub: string | null;
  state: PmSlaState;
} {
  const cls = classifyPmSla(row, nowMs);
  if (cls.reason === 'open_past' && cls.dueYmd) {
    const days = ymdDiffDays(istYmd(nowMs), cls.dueYmd);
    return { primary: breachedDaysLabel(days), sub: null, state: cls.state };
  }
  return { primary: cls.label, sub: null, state: cls.state };
}

export function pmSlaFilterMatches(row: AppRecordRow, wanted: string, nowMs: number = Date.now()): boolean {
  if (!wanted || wanted === 'all') return true;
  const display = pmSlaDisplay(row, nowMs);
  if (wanted === 'Breached' || wanted.startsWith('Breached')) return display.state === 'breached' || display.state === 'late';
  return (display.primary || '') === wanted;
}

export function pmSlaTone(state: PmSlaState): string {
  if (state === 'breached' || state === 'late') return 'border-rose-200 bg-rose-50 text-rose-700';
  if (state === 'due_today') return 'border-amber-200 bg-amber-50 text-amber-800';
  if (state === 'ok' || state === 'at_risk') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-slate-200 bg-slate-50 text-slate-500';
}
