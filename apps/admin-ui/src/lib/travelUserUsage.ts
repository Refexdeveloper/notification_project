/**
 * Travel User usage report.
 * A day counts as used only on or after 21 Nov 2026, and only when that person
 * signed in or touched a travel request on that IST calendar day.
 */

import { personDedupeKey } from '@/lib/personName';
import { isTravelDeadlineSlaBreached } from '@/lib/travelRecordDisplay';
import type { AppRecordRow } from '@/services/appRecordsApi';

export const TRAVEL_USAGE_START_YMD = '2026-11-21';

export type UsageFilter = 'everyone' | 'used' | 'not_used' | 'open' | 'overdue' | 'done_today';

export type UsagePersonInput = {
  user_id?: string | null;
  user_name?: string | null;
  email?: string | null;
  company?: string | null;
  last_sign_in?: string | null;
};

export type UsageDay = {
  ymd: string;
  label: string;
  used: boolean;
};

export type UsageTaskRow = {
  id: string;
  title: string;
  detail: string;
  overdueSince: string | null;
};

export type UsagePersonRow = {
  id: string;
  name: string;
  email: string;
  role: string;
  initials: string;
  lastSeen: string | null;
  usedOnDay: boolean;
  days: UsageDay[];
  open: number;
  overdue: number;
  dueToday: number;
  doneToday: number;
  assigned: number;
  completed: number;
  openTasks: UsageTaskRow[];
};

export type UsageSummary = {
  activeUsers: number;
  withOpenTasks: number;
  usedToday: number;
  notUsedToday: number;
  openTasks: number;
  dueTodayTasks: number;
  overdueTasks: number;
  peopleBehind: number;
  doneToday: number;
};

const WEEKDAY = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

export function istYmd(value: string | Date | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export function todayIstYmd(now = new Date()): string {
  return istYmd(now);
}

export function addDaysYmd(ymd: string, days: number): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekdayLabel(ymd: string): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  return WEEKDAY[date.getUTCDay()] || '';
}

export function usageWeek(selectedYmd: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDaysYmd(selectedYmd, index - 6));
}

function statusBucket(status: unknown): 'open' | 'closed' | 'rejected' {
  const text = String(status || '').toLowerCase();
  if (text.includes('reject')) return 'rejected';
  if (text === 'closed' || text === 'done' || text.includes('complet')) return 'closed';
  return 'open';
}

function rowStamp(row: AppRecordRow, key: string): string {
  const value = row[key];
  return typeof value === 'string' || value instanceof Date ? istYmd(value) : '';
}

function laterSignIn(left: string | null | undefined, right: string | null | undefined): string | null | undefined {
  const leftMs = Date.parse(String(left || '')) || 0;
  const rightMs = Date.parse(String(right || '')) || 0;
  return rightMs > leftMs ? right : left;
}

/** One row per person. Same name or email with two ids counts once. */
export function uniqueUsagePeople(people: UsagePersonInput[]): UsagePersonInput[] {
  const byEmailOrId = new Map<string, UsagePersonInput>();
  for (const person of people || []) {
    const name = String(person.user_name || '').trim();
    if (!name) continue;
    const email = String(person.email || '').trim().toLowerCase();
    const id = String(person.user_id || '').trim().toLowerCase();
    const key = email.includes('@') ? `email:${email}` : (id ? `id:${id}` : `name:${personDedupeKey(name)}`);
    if (!key || key === 'name:') continue;
    const hit = byEmailOrId.get(key);
    if (!hit) {
      byEmailOrId.set(key, { ...person, user_name: name });
      continue;
    }
    hit.last_sign_in = laterSignIn(hit.last_sign_in, person.last_sign_in);
    if (!hit.email && person.email) hit.email = person.email;
    if (name.length > String(hit.user_name || '').length) hit.user_name = name;
    if (!hit.company && person.company) hit.company = person.company;
  }

  const byPerson = new Map<string, UsagePersonInput>();
  for (const person of byEmailOrId.values()) {
    const name = String(person.user_name || '').trim();
    const key = personDedupeKey(name)
      || String(person.email || '').trim().toLowerCase()
      || String(person.user_id || '').trim().toLowerCase();
    if (!key) continue;
    const hit = byPerson.get(key);
    if (!hit) {
      byPerson.set(key, { ...person, user_name: name });
      continue;
    }
    hit.last_sign_in = laterSignIn(hit.last_sign_in, person.last_sign_in);
    if (!hit.email && person.email) hit.email = person.email;
    if (name.length > String(hit.user_name || '').length) hit.user_name = name;
    if (!hit.company && person.company) hit.company = person.company;
    if (!hit.user_id && person.user_id) hit.user_id = person.user_id;
  }
  return [...byPerson.values()];
}

function personKeys(person: UsagePersonInput): Set<string> {
  const keys = new Set<string>();
  const name = personDedupeKey(person.user_name);
  if (name) keys.add(name);
  const id = String(person.user_id || '').trim().toLowerCase();
  if (id) keys.add(id);
  return keys;
}

function recordKeys(row: AppRecordRow): Set<string> {
  const keys = new Set<string>();
  for (const field of ['assigned_to', 'requested_by', 'requestor', 'closed_by']) {
    const name = personDedupeKey(String(row[field] || ''));
    if (name) keys.add(name);
  }
  for (const field of ['assignee_id', 'requested_by_id', 'user_id']) {
    const id = String(row[field] || '').trim().toLowerCase();
    if (id) keys.add(id);
  }
  return keys;
}

function ownsRecord(person: UsagePersonInput, row: AppRecordRow): boolean {
  const mine = personKeys(person);
  for (const key of recordKeys(row)) {
    if (mine.has(key)) return true;
  }
  return false;
}

function activityDays(person: UsagePersonInput, rows: AppRecordRow[]): Set<string> {
  const days = new Set<string>();
  const signIn = istYmd(person.last_sign_in);
  if (signIn) days.add(signIn);
  for (const row of rows) {
    for (const field of ['created_at', 'modified_at', 'updated_at', 'closed_at']) {
      const day = rowStamp(row, field);
      if (day) days.add(day);
    }
  }
  return days;
}

export function dayWasUsed(day: string, activity: Set<string>): boolean {
  if (!day || day < TRAVEL_USAGE_START_YMD) return false;
  return activity.has(day);
}

function endOfIstDayMs(ymd: string): number {
  return Date.parse(`${ymd}T23:59:59+05:30`);
}

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part[0] || '').join('');
  return (letters || name.slice(0, 2) || '?').toUpperCase();
}

function taskTitle(row: AppRecordRow): string {
  return String(row.request_id || row.subject || row.id || 'Request');
}

export function buildUsagePeople(
  people: UsagePersonInput[],
  records: AppRecordRow[],
  selectedYmd: string,
  options: {
    roleFallback?: string;
    isOverdue?: (row: AppRecordRow, cutoffMs: number) => boolean;
    describeOpenTask?: (row: AppRecordRow, overdue: boolean) => {
      title?: string;
      detail?: string;
      overdueSince?: string | null;
    };
  } = {},
): UsagePersonRow[] {
  const roleFallback = options.roleFallback || 'Travel user';
  const overdueOf = options.isOverdue || ((row, cutoff) => isTravelDeadlineSlaBreached(row, cutoff));
  const describeOpenTask = options.describeOpenTask;
  const week = usageWeek(selectedYmd);
  const dueCutoff = endOfIstDayMs(selectedYmd);
  return (people || [])
    .filter((person) => String(person.user_name || '').trim())
    .map((person) => {
      const mine = (records || []).filter((row) => ownsRecord(person, row));
      const activity = activityDays(person, mine);
      let open = 0;
      let overdue = 0;
      let dueToday = 0;
      let doneToday = 0;
      let assigned = 0;
      let completed = 0;
      const openTasks: UsageTaskRow[] = [];
      for (const row of mine) {
        const bucket = statusBucket(row.status || row.status_raw);
        if (bucket === 'rejected') continue;
        assigned += 1;
        if (bucket === 'closed') {
          completed += 1;
          const closedDay = rowStamp(row, 'closed_at') || rowStamp(row, 'modified_at') || rowStamp(row, 'updated_at');
          if (closedDay === selectedYmd) doneToday += 1;
          continue;
        }
        open += 1;
        const expected = rowStamp(row, 'expected_at') || rowStamp(row, 'sla_deadline') || rowStamp(row, 'deadline');
        if (expected && expected === selectedYmd) dueToday += 1;
        const pastDue = Boolean(expected && expected < selectedYmd);
        const taskOverdue = pastDue || overdueOf(row, dueCutoff);
        if (taskOverdue) overdue += 1;
        const described = describeOpenTask?.(row, taskOverdue);
        openTasks.push({
          id: String(row.id || taskTitle(row)),
          title: described?.title || taskTitle(row),
          detail: described?.detail || '',
          overdueSince: taskOverdue ? (described?.overdueSince || null) : null,
        });
      }
      const days = week.map((ymd) => ({
        ymd,
        label: weekdayLabel(ymd),
        used: dayWasUsed(ymd, activity),
      }));
      return {
        id: String(person.user_id || person.email || person.user_name),
        name: String(person.user_name).trim(),
        email: String(person.email || ''),
        role: String(person.company || '').trim() || roleFallback,
        initials: initials(String(person.user_name)),
        lastSeen: person.last_sign_in || null,
        usedOnDay: dayWasUsed(selectedYmd, activity),
        days,
        open,
        overdue,
        dueToday,
        doneToday,
        assigned,
        completed,
        openTasks,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export function summarizeUsage(rows: UsagePersonRow[]): UsageSummary {
  return rows.reduce<UsageSummary>((sum, row) => {
    sum.activeUsers += 1;
    if (row.open > 0) sum.withOpenTasks += 1;
    if (row.usedOnDay) sum.usedToday += 1;
    else sum.notUsedToday += 1;
    sum.openTasks += row.open;
    sum.dueTodayTasks += row.dueToday;
    sum.overdueTasks += row.overdue;
    if (row.overdue > 0) sum.peopleBehind += 1;
    sum.doneToday += row.doneToday;
    return sum;
  }, {
    activeUsers: 0,
    withOpenTasks: 0,
    usedToday: 0,
    notUsedToday: 0,
    openTasks: 0,
    dueTodayTasks: 0,
    overdueTasks: 0,
    peopleBehind: 0,
    doneToday: 0,
  });
}

export function filterUsagePeople(rows: UsagePersonRow[], filter: UsageFilter, query: string): UsagePersonRow[] {
  const needle = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter === 'used' && !row.usedOnDay) return false;
    if (filter === 'not_used' && row.usedOnDay) return false;
    if (filter === 'open' && row.open <= 0) return false;
    if (filter === 'overdue' && row.overdue <= 0) return false;
    if (filter === 'done_today' && row.doneToday <= 0) return false;
    if (!needle) return true;
    return `${row.name} ${row.email} ${row.role}`.toLowerCase().includes(needle);
  });
}

export function usageExcelCsv(summary: UsageSummary, rows: UsagePersonRow[], selectedYmd: string): string {
  const lines = [
    ['User usage report', selectedYmd],
    ['Active users', String(summary.activeUsers)],
    ['Used the app', String(summary.usedToday)],
    ['Not used', String(summary.notUsedToday)],
    ['Open tasks', String(summary.openTasks)],
    ['Overdue tasks', String(summary.overdueTasks)],
    ['Done today', String(summary.doneToday)],
    [],
    ['Name', 'Email', 'Role', 'Used', 'Last seen', 'Open', 'Overdue', 'Due today', 'Done today', 'Assigned', 'Completed'],
    ...rows.map((row) => [
      row.name,
      row.email,
      row.role,
      row.usedOnDay ? 'Used' : 'Not used',
      row.lastSeen || '',
      String(row.open),
      String(row.overdue),
      String(row.dueToday),
      String(row.doneToday),
      String(row.assigned),
      String(row.completed),
    ]),
  ];
  return lines.map((line) => line.map(csvCell).join(',')).join('\r\n');
}

function csvCell(value: string): string {
  return `"${String(value || '').replace(/"/g, '""')}"`;
}
