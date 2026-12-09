import type { AppRecordColumn, AppRecordRow } from '@/services/appRecordsApi';
import { loadDatabaseItems } from '@/services/databaseApi';

/** Procurement to Pay — SLA from PO expected delivery / PR required date → expected_at. */
export const P2P_DASH_COLUMNS: AppRecordColumn[] = [
  { id: 'request_id', label: 'Doc ID' },
  { id: 'subject', label: 'Type' },
  { id: 'requested_by', label: 'Requester' },
  { id: 'status', label: 'Status' },
  { id: 'entity', label: 'Entity' },
  { id: 'amount', label: 'Amount' },
  { id: 'created_at', label: 'Created' },
  { id: 'sla', label: 'SLA' },
];

const IST = 'Asia/Kolkata';
const istYmdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** PO expected_delivery_date / PR required_date serialized as expected_at. */
export function p2pDeadlineAt(row: AppRecordRow): Date | null {
  const raw = row.expected_at || row.sla_expected_at || row.deadline || row.required_date || row.expected_delivery_date;
  if (!raw) return null;
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d;
}

function p2pClosedAt(row: AppRecordRow): Date | null {
  const closed = row.closed_at || row.completed_at || row.vendor_delivery_confirmed_date;
  if (!closed) return null;
  const d = new Date(String(closed));
  return Number.isNaN(d.getTime()) ? null : d;
}

function p2pAsOf(row: AppRecordRow, now = new Date()): Date {
  const status = String(row.status || '').toLowerCase();
  if (status === 'closed' || status === 'rejected' || status === 'completed' || status === 'done') {
    return p2pClosedAt(row) || now;
  }
  return now;
}

/** Calendar days from delivery/required day → as-of day (IST). Positive = past due. */
export function p2pSlaDayDelta(row: AppRecordRow, now = new Date()): number | null {
  const deadline = p2pDeadlineAt(row);
  if (!deadline) return null;
  const asOf = p2pAsOf(row, now);
  const from = Date.parse(`${istYmdFmt.format(deadline)}T00:00:00Z`);
  const to = Date.parse(`${istYmdFmt.format(asOf)}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

/**
 * Breached when Required / Delivery date passed while still open,
 * or closed/rejected after the deadline (when a close timestamp exists).
 * Lean P2P rows often lack closed_at — closed without a close time are not counted.
 */
export function isP2pSlaBreached(row: AppRecordRow, now = new Date()): boolean {
  const deadline = p2pDeadlineAt(row);
  if (!deadline) return false;
  const status = String(row.status || '').toLowerCase();
  if (status === 'closed' || status === 'rejected' || status === 'completed' || status === 'done') {
    const closed = p2pClosedAt(row);
    if (!closed) return false;
    return closed.getTime() > deadline.getTime();
  }
  return now.getTime() > deadline.getTime();
}

export function countP2pSlaBreached(rows: AppRecordRow[], now = new Date()): number {
  return (rows || []).filter((row) => isP2pSlaBreached(row, now)).length;
}

/** Column filter stays Breached / On track while the cell shows the day count. */
export const P2P_SLA_FILTER_OPTIONS = ['Breached', 'On track'] as const;

export function p2pSlaFilterMatches(row: AppRecordRow, wanted: string, now = new Date()): boolean {
  const label = String(wanted || '').trim().toLowerCase();
  const sla = p2pSlaDisplay(row, now);
  if (label.startsWith('breach')) return sla.state === 'breached';
  if (label === 'on track' || label === 'ok') return sla.state === 'ok';
  return sla.primary === String(wanted || '').trim();
}

/** SLA column: "Breached · 2 days", "Breached · 1 day", "Breached · today". */
export function p2pSlaDisplay(
  row: AppRecordRow,
  now = new Date(),
): { primary: string; state: 'breached' | 'ok' | 'none' } {
  const deadline = p2pDeadlineAt(row);
  if (!deadline) return { primary: '', state: 'none' };
  const days = p2pSlaDayDelta(row, now);
  if (isP2pSlaBreached(row, now)) {
    if (days == null || days <= 0) return { primary: 'Breached · today', state: 'breached' };
    return { primary: `Breached · ${days} ${days === 1 ? 'day' : 'days'}`, state: 'breached' };
  }
  if (days == null || days >= 0) return { primary: 'Due today', state: 'ok' };
  const left = Math.abs(days);
  return { primary: left === 1 ? '1d left' : `${left}d left`, state: 'ok' };
}

function coerceIsoDate(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim();
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

type P2pPublicPoDetail = {
  data?: {
    po?: { id?: number; expectedDeliveryDate?: string | null };
    pr?: { id?: number; requiredDate?: string | null };
  };
};

/**
 * Localhost enrichment: PO public insights expose expectedDeliveryDate + nested PR requiredDate.
 * Used when NE lean records lack expected_at (GCP mapping not deployed yet).
 */
export async function enrichP2pExpectedAtFromPublicApi(
  rows: AppRecordRow[],
  opts: { concurrency?: number; fetchImpl?: typeof fetch } = {},
): Promise<AppRecordRow[]> {
  const list = rows || [];
  if (!list.length) return list;
  if (list.some((r) => r.expected_at)) return list;

  const fetchFn = opts.fetchImpl || fetch;
  const concurrency = Math.max(1, Math.min(opts.concurrency || 8, 16));
  const poDue = new Map<string, string>();
  const prDue = new Map<string, string>();

  const poIds = [...new Set(
    list
      .filter((r) => String(r.process_id || '') === 'purchase_orders')
      .map((r) => String(r.request_id || '').replace(/^PO-/i, ''))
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
        /* skip — leave expected_at null */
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

function dueFromP2pPayload(processId: string, payload: Record<string, unknown>): string | null {
  if (processId === 'purchase_orders') {
    return coerceIsoDate(payload.expected_delivery_date ?? payload.expectedDeliveryDate);
  }
  if (processId === 'purchase_requests') {
    return coerceIsoDate(payload.required_date ?? payload.requiredDate);
  }
  return coerceIsoDate(payload.expected_delivery_date ?? payload.required_date);
}

/**
 * Lean P2P records omit expected_at. The database explorer already returns
 * purchase_orders.expected_delivery_date and purchase_requests.required_date.
 */
export async function stampP2pDeadlinesFromMirror(
  applicationId: string,
  rows: AppRecordRow[],
): Promise<AppRecordRow[]> {
  const list = rows || [];
  if (!list.length) return list;
  if (list.some((row) => p2pDeadlineAt(row))) return list;

  const dueByKey = new Map<string, string>();
  const confirmedByKey = new Map<string, string>();
  const pageSize = 100;
  let page = 1;
  let pages = 1;
  while (page <= pages && page <= 8) {
    const res = await loadDatabaseItems({
      applicationId,
      environment: 'production',
      page,
      pageSize,
    });
    const data = res.page;
    if (!data) break;
    pages = Math.max(1, Number(data.page_count) || Math.ceil(Number(data.total || 0) / pageSize) || 1);
    for (const item of data.items || []) {
      const payload = item.source_payload;
      if (!payload || typeof payload !== 'object') continue;
      const rec = payload as Record<string, unknown>;
      const proc = String(item.process_id || '');
      const id = String(item.instance_id || rec.id || '').replace(/^(PO|PR)-/i, '');
      if (!proc || !id) continue;
      const due = dueFromP2pPayload(proc, rec);
      if (due) dueByKey.set(`${proc}:${id}`, due);
      const confirmed = coerceIsoDate(rec.vendor_delivery_confirmed_date);
      if (confirmed) confirmedByKey.set(`${proc}:${id}`, confirmed);
    }
    page += 1;
  }
  if (!dueByKey.size) return list;

  return list.map((row) => {
    if (p2pDeadlineAt(row)) return row;
    const proc = String(row.process_id || '');
    const rid = String(row.request_id || row.id || '').replace(/^(PO|PR)-/i, '');
    const due = dueByKey.get(`${proc}:${rid}`);
    if (!due) return row;
    const next: AppRecordRow = { ...row, expected_at: due };
    const confirmed = confirmedByKey.get(`${proc}:${rid}`);
    if (confirmed && !row.vendor_delivery_confirmed_date) {
      next.vendor_delivery_confirmed_date = confirmed;
    }
    return next;
  });
}
