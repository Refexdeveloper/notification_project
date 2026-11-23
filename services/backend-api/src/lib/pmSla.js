'use strict';

/**
 * Project Management SLA.
 * Compare calendar dates in Asia/Kolkata. Kissflow End_Date is midnight UTC,
 * so a raw timestamp comparison marks a task breached on its own due date.
 *
 * Breached when:
 *   open AND date(expected_at IST) < today IST
 *   OR closed AND closed_at is set AND date(closed_at IST) > date(expected_at IST)
 * Rejected / withdrawn are excluded. Open rows with no expected_at are "No due date".
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const PM_COMPLETION_DATE_FIELDS = [
  { id: '_completed_at', name: '_completed_at', label: 'Task completion date', type: 'datetime', sample: null, occurrences: 0 },
  { id: 'Completed_Date', name: 'Completed_Date', label: 'Task completion date', type: 'datetime', sample: null, occurrences: 0 },
  { id: 'Completed_On', name: 'Completed_On', label: 'Task completion date', type: 'datetime', sample: null, occurrences: 0 },
];

function kissflowTimeMs(value) {
  if (value == null || value === '') return NaN;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }
  if (typeof value === 'number') {
    if (value > 1e12) return value;
    if (value > 1e9) return value * 1000;
    return NaN;
  }
  if (typeof value === 'object') return kissflowTimeMs(value.v ?? value.dv ?? value.Value ?? value.value);
  const text = String(value).trim();
  if (!text) return NaN;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : NaN;
}

function istYmd(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function ymdAddDays(ymd, days) {
  const base = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(base)) return '';
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10);
}

function ymdDiffDays(later, earlier) {
  const a = Date.parse(`${later}T00:00:00Z`);
  const b = Date.parse(`${earlier}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  return Math.round((a - b) / DAY_MS);
}

function pmStatusBucket(row) {
  const s = String(
    row?.status
    || row?.status_bucket
    || row?.status_raw
    || row?._status
    || row?.Task_Status
    || row?.TStatus
    || '',
  ).toLowerCase();
  if (/reject|withdraw|cancel/.test(s)) return 'rejected';
  if (s === 'closed' || s === 'completed' || s === 'complete' || s === 'done' || s.includes('complet')) {
    return 'closed';
  }
  return 'open';
}

function expectedAtMs(row) {
  return kissflowTimeMs(
    row?.expected_at
    ?? row?.end_date
    ?? row?.End_Date
    ?? row?.fetch_End_date
    ?? row?.deadline
    ?? row?.Deadline
    ?? row?.SLA_Deadline
    ?? row?.ExpectedAt
    ?? row?.Expected_At,
  );
}

function closedAtMs(row) {
  return kissflowTimeMs(
    row?.closed_at
    ?? row?.completed_at
    ?? row?._completed_at
    ?? row?.Completed_Date
    ?? row?.Completed_On
    ?? row?.Task_Completed_Date
    ?? row?.Completion_Date,
  );
}

function isPmTaskProcessId(processId) {
  return /project_sub_task/i.test(String(processId || ''));
}

function isPmSubtaskProcessId(processId) {
  const pid = String(processId || '');
  return /sub_task_process/i.test(pid) && !/project_sub_task/i.test(pid);
}

function isPmBotOrTestTask(row) {
  const assigned = String(row?.assigned_to || row?.owner || row?.Assigned_To || '').trim().toLowerCase();
  const subject = String(row?.subject || row?.Task_Name || row?.Name || row?._title || '').toLowerCase();
  if (assigned === 'bot') return true;
  if (subject.includes('postman task')) return true;
  if (/(^|[^a-z])test([^a-z]|$)/.test(subject)) return true;
  return false;
}

function ownerGroupKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * @returns {{
 *   label: string,
 *   state: 'breached' | 'due_today' | 'at_risk' | 'ok' | 'late' | 'none' | 'excluded',
 *   reason: string,
 *   dueYmd: string
 * }}
 */
function classifyPmSla(row, nowMs = Date.now()) {
  const bucket = pmStatusBucket(row);
  if (bucket === 'rejected') {
    return { label: '', state: 'excluded', reason: 'rejected', dueYmd: '' };
  }
  const due = expectedAtMs(row);
  const today = istYmd(nowMs);
  if (!Number.isFinite(due)) {
    return { label: 'No due date', state: 'none', reason: 'no_due_date', dueYmd: '' };
  }
  const dueYmd = istYmd(due);
  if (bucket === 'closed') {
    const closed = closedAtMs(row);
    if (!Number.isFinite(closed)) {
      return { label: 'No completion date', state: 'none', reason: 'closed_untracked', dueYmd };
    }
    const closedYmd = istYmd(closed);
    if (closedYmd > dueYmd) {
      return { label: 'Completed late', state: 'late', reason: 'closed_late', dueYmd };
    }
    return { label: 'Completed on time', state: 'ok', reason: 'closed_on_time', dueYmd };
  }
  if (dueYmd < today) {
    return { label: 'Breached', state: 'breached', reason: 'open_past', dueYmd };
  }
  if (dueYmd === today) {
    return { label: 'Due today', state: 'due_today', reason: 'due_today', dueYmd };
  }
  const horizon = ymdAddDays(today, 3);
  if (dueYmd <= horizon) {
    return { label: 'On track', state: 'at_risk', reason: 'at_risk', dueYmd };
  }
  return { label: 'On track', state: 'ok', reason: 'on_track', dueYmd };
}

function isPmSlaBreached(row, nowMs = Date.now(), opts = {}) {
  if (opts.excludeBot && isPmBotOrTestTask(row)) return false;
  const reason = classifyPmSla(row, nowMs).reason;
  return reason === 'open_past' || reason === 'closed_late';
}

function emptySlice() {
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

function projectKeyOf(row) {
  return String(row?.project_id || row?.project_key || '').trim();
}

function isIndividualProjectLabel(key) {
  return /^individual task$/i.test(String(key || '').trim());
}

function buildPmSlaReport(records, { nowMs = Date.now(), excludeBot = false } = {}) {
  const tasks = emptySlice();
  const subtasks = emptySlice();
  const projectIds = new Set();
  const overdueProjectIds = new Set();
  let completionDateSynced = false;
  const today = istYmd(nowMs);

  for (const row of records || []) {
    const pid = row?.process_id || row?._process_id || '';
    const task = isPmTaskProcessId(pid);
    const sub = isPmSubtaskProcessId(pid);
    if (!task && !sub) continue;
    const slice = task ? tasks : subtasks;
    const bucket = pmStatusBucket(row);
    const bot = isPmBotOrTestTask(row);
    if (bot && bucket === 'open') slice.bot_assigned += 1;
    if (bucket === 'closed' && Number.isFinite(closedAtMs(row))) completionDateSynced = true;
    const cls = classifyPmSla(row, nowMs);
    if (bot && cls.reason === 'open_past') slice.bot_breached += 1;
    if (excludeBot && bot) {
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
    } else if (cls.reason === 'closed_late') {
      slice.breached_closed_late += 1;
    } else if (cls.reason === 'due_today') {
      slice.due_today += 1;
    } else if (cls.reason === 'at_risk') {
      slice.at_risk += 1;
    } else if (cls.reason === 'no_due_date' && bucket === 'open') {
      slice.no_due_date += 1;
    }
    if (task) {
      const key = projectKeyOf(row);
      if (key) {
        projectIds.add(key);
        if (cls.reason === 'open_past' && !isIndividualProjectLabel(key)) overdueProjectIds.add(key);
      }
    }
  }

  tasks.breached_total = tasks.breached_open + tasks.breached_closed_late;
  subtasks.breached_total = subtasks.breached_open + subtasks.breached_closed_late;

  return {
    tasks,
    subtasks,
    projects: {
      overdue: overdueProjectIds.size,
      total: projectIds.size,
    },
    by_process: {
      Project_Sub_Task_A01: tasks,
      Sub_Task_Process_A00: subtasks,
    },
    exclude_bot: Boolean(excludeBot),
    completion_date_synced: completionDateSynced,
    late_note: completionDateSynced
      ? ''
      : 'Late completions not tracked (completion date not synced)',
  };
}

module.exports = {
  IST_OFFSET_MS,
  PM_COMPLETION_DATE_FIELDS,
  kissflowTimeMs,
  istYmd,
  pmStatusBucket,
  expectedAtMs,
  closedAtMs,
  isPmTaskProcessId,
  isPmSubtaskProcessId,
  isPmBotOrTestTask,
  ownerGroupKey,
  classifyPmSla,
  isPmSlaBreached,
  buildPmSlaReport,
};
