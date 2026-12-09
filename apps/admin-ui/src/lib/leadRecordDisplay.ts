import type { AppRecordColumn, AppRecordRow } from '@/services/appRecordsApi';

const LEAD_DAY_MS = 24 * 60 * 60 * 1000;

function toMs(value: unknown): number {
  if (!value) return NaN;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? ms : NaN;
}

function leadDueMs(row: AppRecordRow): number {
  return toMs(row.expected_at ?? row.deadline ?? row.Deadline ?? row.sla_deadline ?? row.SLA_Deadline);
}

function leadStatusClosed(row: AppRecordRow): boolean {
  const status = String(row.status || row.status_raw || '').toLowerCase();
  return status.includes('complet')
    || status === 'close'
    || status === 'closed'
    || status === 'done'
    || status.includes('reject');
}

/**
 * Lead Tracker SLA — Kissflow Deadline (mapped to expected_at).
 * Open and past that deadline is Breached. `days` is whole days past the deadline.
 */
export function leadSlaDisplay(row: AppRecordRow, nowMs: number = Date.now()): {
  primary: string;
  state: 'breached' | 'ok';
  days: number | null;
} {
  const due = leadDueMs(row);
  if (Number.isFinite(due) && !leadStatusClosed(row) && due < nowMs) {
    const days = Math.max(0, Math.floor((nowMs - due) / LEAD_DAY_MS));
    return { primary: 'Breached', state: 'breached', days };
  }
  return { primary: 'On track', state: 'ok', days: null };
}

/** SLA column text. Breached includes the days past the Kissflow deadline. */
export function leadSlaBadgeText(display: {
  primary: string;
  state: 'breached' | 'ok';
  days: number | null;
}): string {
  if (display.state !== 'breached' || display.days == null) return display.primary || 'On track';
  const n = display.days;
  return `Breached · ${n} ${n === 1 ? 'day' : 'days'}`;
}

/** Filter value for the SLA column — Breached or On track, without the day count. */
export function leadSlaFilterLabel(row: AppRecordRow, nowMs: number = Date.now()): string {
  return leadSlaDisplay(row, nowMs).primary;
}

export function isLeadSlaBreached(row: AppRecordRow, nowMs: number = Date.now()): boolean {
  return leadSlaDisplay(row, nowMs).state === 'breached';
}

export function countLeadSlaBreached(rows: AppRecordRow[], nowMs: number = Date.now()): number {
  return (rows || []).filter((row) => isLeadSlaBreached(row, nowMs)).length;
}

/** Keep the API column list and insert SLA after Status when it is missing. */
export function ensureLeadSlaColumn(columns: AppRecordColumn[]): AppRecordColumn[] {
  const list = Array.isArray(columns) ? columns : [];
  if (!list.length || list.some((col) => col.id === 'sla')) return list;
  const sla: AppRecordColumn = { id: 'sla', label: 'SLA' };
  const statusAt = list.findIndex((col) => col.id === 'status');
  if (statusAt < 0) return [...list, sla];
  return [...list.slice(0, statusAt + 1), sla, ...list.slice(statusAt + 1)];
}
