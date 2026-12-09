import type { AppRecordColumn, AppRecordRow } from '@/services/appRecordsApi';

/**
 * Procurement to Pay SLA (Kissflow / p2p_system):
 * a purchase order is breached when it is still open past expected delivery,
 * and a purchase request is breached when it is still open past its required date.
 * Closed rows count only when a close time is after that date.
 * `days` is the IST calendar-day gap (positive = past due).
 */
const IST = 'Asia/Kolkata';
const istYmdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function toDate(value: unknown): Date | null {
  if (value == null || value === '') return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** PO expected delivery / PR required date, already stored as expected_at when the API mapped it. */
export function p2pDeadlineAt(row: AppRecordRow): Date | null {
  return toDate(
    row.expected_at
    ?? row.sla_expected_at
    ?? row.deadline
    ?? row.Deadline
    ?? row.required_date
    ?? row.Required_Date
    ?? row.expected_delivery_date
    ?? row.Expected_Delivery_Date
    ?? row.due_date,
  );
}

function p2pClosedAt(row: AppRecordRow): Date | null {
  return toDate(row.closed_at || row.completed_at || row.vendor_delivery_confirmed_date);
}

function p2pTerminal(row: AppRecordRow): boolean {
  const status = String(row.status || '').toLowerCase();
  return status === 'closed'
    || status === 'rejected'
    || status === 'completed'
    || status === 'done';
}

function p2pAsOf(row: AppRecordRow, now: Date): Date {
  if (!p2pTerminal(row)) return now;
  return p2pClosedAt(row) || now;
}

function istDayIndex(date: Date): number {
  const ymd = istYmdFmt.format(date);
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : NaN;
}

function asDate(now: Date | number = new Date()): Date {
  return now instanceof Date ? now : new Date(now);
}

/** Calendar days from the delivery/required day to the as-of day (IST). Positive = past due. */
export function p2pSlaDayDelta(row: AppRecordRow, now: Date | number = new Date()): number | null {
  const at = asDate(now);
  const deadline = p2pDeadlineAt(row);
  if (!deadline) return null;
  const from = istDayIndex(deadline);
  const to = istDayIndex(p2pAsOf(row, at));
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

export function isP2pSlaBreached(row: AppRecordRow, now: Date | number = new Date()): boolean {
  const at = asDate(now);
  const deadline = p2pDeadlineAt(row);
  if (!deadline) return false;
  if (p2pTerminal(row)) {
    const closed = p2pClosedAt(row);
    if (!closed) return false;
    return closed.getTime() > deadline.getTime();
  }
  return at.getTime() > deadline.getTime();
}

export function p2pSlaDisplay(row: AppRecordRow, nowMs: number = Date.now()): {
  primary: string;
  state: 'breached' | 'ok';
  days: number | null;
} {
  const now = new Date(nowMs);
  if (!p2pDeadlineAt(row)) return { primary: 'On track', state: 'ok', days: null };
  const days = p2pSlaDayDelta(row, now);
  if (isP2pSlaBreached(row, now)) {
    return { primary: 'Breached', state: 'breached', days };
  }
  return { primary: 'On track', state: 'ok', days };
}

export function p2pSlaBadgeText(display: {
  primary: string;
  state: 'breached' | 'ok';
  days: number | null;
}): string {
  if (display.state !== 'breached') return display.primary || 'On track';
  const n = display.days;
  if (n == null || n <= 0) return 'Breached · today';
  return `Breached · ${n} ${n === 1 ? 'day' : 'days'}`;
}

export function p2pSlaFilterLabel(row: AppRecordRow, nowMs: number = Date.now()): string {
  return p2pSlaDisplay(row, nowMs).primary;
}

export function countP2pSlaBreached(rows: AppRecordRow[], now: Date | number = new Date()): number {
  const at = now instanceof Date ? now : new Date(now);
  return (rows || []).filter((row) => isP2pSlaBreached(row, at)).length;
}

export function ensureP2pSlaColumn(columns: AppRecordColumn[]): AppRecordColumn[] {
  const list = Array.isArray(columns) ? columns : [];
  if (!list.length || list.some((col) => col.id === 'sla')) return list;
  const sla: AppRecordColumn = { id: 'sla', label: 'SLA' };
  const statusAt = list.findIndex((col) => col.id === 'status');
  if (statusAt < 0) return [...list, sla];
  return [...list.slice(0, statusAt + 1), sla, ...list.slice(statusAt + 1)];
}

function coerceIsoDate(raw: unknown): string | null {
  const date = toDate(raw);
  return date ? date.toISOString() : null;
}

type P2pPublicPoDetail = {
  data?: {
    po?: { id?: number; expectedDeliveryDate?: string | null };
    pr?: { id?: number; requiredDate?: string | null };
  };
};

/**
 * Lean P2P records often omit the due date. The public PO insight carries
 * expectedDeliveryDate (PO) and requiredDate (PR) — the Kissflow SLA clocks.
 */
export async function enrichP2pExpectedAtFromPublicApi(
  rows: AppRecordRow[],
  opts: { concurrency?: number; fetchImpl?: typeof fetch } = {},
): Promise<AppRecordRow[]> {
  const list = rows || [];
  if (!list.length) return list;
  if (list.some((row) => row.expected_at)) return list;

  const fetchFn = opts.fetchImpl || fetch;
  const concurrency = Math.max(1, Math.min(opts.concurrency || 8, 16));
  const poDue = new Map<string, string>();
  const prDue = new Map<string, string>();

  const poIds = [...new Set(
    list
      .filter((row) => String(row.process_id || '') === 'purchase_orders')
      .map((row) => String(row.request_id || '').replace(/^PO-/i, ''))
      .filter((id) => /^\d+$/.test(id)),
  )];

  let cursor = 0;
  async function worker() {
    while (cursor < poIds.length) {
      const idx = cursor;
      cursor += 1;
      const id = poIds[idx];
      try {
        const res = await fetchFn(`/api/p2p-public/api/po/public/insights/po/${encodeURIComponent(id)}`, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) continue;
        const body = (await res.json()) as P2pPublicPoDetail;
        const poIso = coerceIsoDate(body?.data?.po?.expectedDeliveryDate);
        if (poIso) poDue.set(id, poIso);
        const prId = body?.data?.pr?.id;
        const prIso = coerceIsoDate(body?.data?.pr?.requiredDate);
        if (prId != null && prIso) prDue.set(String(prId), prIso);
      } catch {
        /* leave expected_at empty when the public insight is unavailable */
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, poIds.length || 1) }, () => worker()));
  if (!poDue.size && !prDue.size) return list;

  return list.map((row) => {
    if (row.expected_at) return row;
    const proc = String(row.process_id || '');
    const rid = String(row.request_id || '').replace(/^(PO|PR)-/i, '');
    if (proc === 'purchase_orders') {
      const due = poDue.get(rid);
      return due ? { ...row, expected_at: due } : row;
    }
    if (proc === 'purchase_requests') {
      const due = prDue.get(rid);
      return due ? { ...row, expected_at: due } : row;
    }
    return row;
  });
}
