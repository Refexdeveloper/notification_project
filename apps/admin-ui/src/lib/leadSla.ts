import type { AppRecordColumn, AppRecordRow } from '@/services/appRecordsApi';
import type { KissflowApplication } from '@/mocks/applications';
import { loadDatabaseItems } from '@/services/databaseApi';
import { REFEX_ENV_CONFIG } from '@/seeds/refexAppCatalog';
import { fetchAllLeadItems } from '@/services/leadReport';

/** Lead Tracker — SLA from Kissflow Deadline (expected_at). */
export const LEAD_DASH_COLUMNS: AppRecordColumn[] = [
  { id: 'request_id', label: 'Lead ID' },
  { id: 'subject', label: 'Lead name' },
  { id: 'requested_by', label: 'Owner' },
  { id: 'assigned_to', label: 'Assigned to' },
  { id: 'status', label: 'Status' },
  { id: 'entity', label: 'Entity' },
  { id: 'website', label: 'Website' },
  { id: 'created_at', label: 'Created' },
  { id: 'sla', label: 'SLA' },
];

const LEAD_PUBLIC_ID = /\bLEAD-[A-Z0-9]+-\d+\b/i;

function leadWebsiteName(row: AppRecordRow): string {
  return String(row.website || row.website_name || row.Website_and_form || row.Website || '').trim();
}

/** Lead ID column — LEAD-RMC-0024, or the website plus the number, such as Refex Mobility-1209. */
export function leadPublicId(row: AppRecordRow): string {
  const fields = [
    row.request_id,
    row.subject,
    row.Name,
    row.name,
    row.Lead_ID,
    row.Lead_Id,
    row.Lead_Number,
    row.lead_number,
  ];
  for (const value of fields) {
    const match = String(value ?? '').match(LEAD_PUBLIC_ID);
    if (match) return match[0];
  }
  const raw = String(row.request_id ?? '').trim();
  const website = leadWebsiteName(row);
  if (/^\d+$/.test(raw) && website) return `${website}-${raw}`;
  return raw || '—';
}

const IST = 'Asia/Kolkata';
const istYmdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Kissflow Deadline (+ follow-up / expected aliases) → expected_at. */
export function leadDeadlineAt(row: AppRecordRow): Date | null {
  const raw = row.expected_at
    || row.sla_expected_at
    || row.deadline
    || row.Deadline
    || row.Latest_Followup_Date
    || row.latest_followup_date;
  if (!raw) return null;
  const cleaned = String(raw).replace(/\s+Asia\/Kolkata$/i, '').trim();
  const d = new Date(cleaned);
  return Number.isNaN(d.getTime()) ? null : d;
}

function leadIsFinished(row: AppRecordRow): boolean {
  const status = String(row.status || row.status_raw || '').toLowerCase();
  return status === 'closed'
    || status === 'rejected'
    || status === 'completed'
    || status === 'done'
    || status.includes('complet')
    || status.includes('withdraw');
}

function leadClosedAt(row: AppRecordRow): Date | null {
  const closed = row.closed_at || row.completed_at;
  if (!closed) return null;
  const d = new Date(String(closed));
  return Number.isNaN(d.getTime()) ? null : d;
}

function leadClosedOrNow(row: AppRecordRow, now = new Date()): Date {
  return leadClosedAt(row) || now;
}

function leadIstYmd(date: Date): string {
  return istYmdFmt.format(date);
}

/** Calendar days from Deadline day → as-of day (IST). Positive = past due. */
export function leadSlaDayDelta(row: AppRecordRow, now = new Date()): number | null {
  const deadline = leadDeadlineAt(row);
  if (!deadline) return null;
  const asOf = leadClosedOrNow(row, now);
  const from = Date.parse(`${leadIstYmd(deadline)}T00:00:00Z`);
  const to = Date.parse(`${leadIstYmd(asOf)}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

/**
 * Lead Tracker SLA: Kissflow Deadline.
 * Open (or still in progress) and the deadline has passed.
 * A finished lead counts only when its close time is after that deadline.
 * Finished rows with no close time are not breached — comparing them to "now" would mark every old closed lead.
 */
export function isLeadSlaBreached(row: AppRecordRow, now = new Date()): boolean {
  const deadline = leadDeadlineAt(row);
  if (!deadline) return false;
  if (leadIsFinished(row)) {
    const closed = leadClosedAt(row);
    return Boolean(closed && closed.getTime() > deadline.getTime());
  }
  return now.getTime() > deadline.getTime();
}

export function countLeadSlaBreached(rows: AppRecordRow[], now = new Date()): number {
  return (rows || []).filter((row) => isLeadSlaBreached(row, now)).length;
}

export const LEAD_SLA_FILTER_OPTIONS = ['Breached', 'On track'] as const;

/** Column filter stays Breached / On track so each day count does not become its own option. */
export function leadSlaFilterMatches(row: AppRecordRow, wanted: string, now = new Date()): boolean {
  if (!wanted || wanted === 'all') return true;
  const display = leadSlaDisplay(row, now);
  if (wanted === 'Breached' || wanted.startsWith('Breached')) return display.state === 'breached';
  if (wanted === 'On track') return display.state === 'ok';
  return display.primary === wanted;
}

function deadlineFromMirrorPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const raw = payload as Record<string, unknown>;
  return coerceIsoDate(
    raw.Deadline
    ?? raw.deadline
    ?? raw.Latest_Followup_Date
    ?? raw.latest_followup_date
    ?? raw.ExpectedAt
    ?? raw.Expected_At,
  );
}

/**
 * Lean dashboard rows omit Kissflow Deadline. Copy it from the mirror snapshot
 * (database items, source=item) so the SLA card and column use the same due date.
 */
export async function stampLeadDeadlinesFromMirror(
  applicationId: string,
  rows: AppRecordRow[],
): Promise<AppRecordRow[]> {
  const list = rows || [];
  if (!list.length || list.some((row) => leadDeadlineAt(row))) return list;
  const byId = new Map<string, string>();
  const pageSize = 100;
  let page = 1;
  let pageCount = 1;
  while (page <= pageCount && page <= 15) {
    const batchEnd = Math.min(pageCount, page + 2, 15);
    const pages = await Promise.all(
      Array.from({ length: batchEnd - page + 1 }, (_, offset) => loadDatabaseItems({
        applicationId,
        environment: 'production',
        page: page + offset,
        pageSize,
        source: 'item',
      })),
    );
    for (const res of pages) {
      if (!res.page) continue;
      pageCount = Math.max(pageCount, Number(res.page.page_count || 1));
      for (const item of res.page.items || []) {
        const due = deadlineFromMirrorPayload(item.source_payload);
        if (!due) continue;
        const id = String(item.instance_id || '').trim();
        const req = String(item.request_id || '').trim();
        if (id) byId.set(id, due);
        if (req) byId.set(`req:${req}`, due);
      }
    }
    page = batchEnd + 1;
  }
  if (!byId.size) return list;
  return list.map((row) => {
    if (leadDeadlineAt(row)) return row;
    const due = byId.get(String(row.id || '').trim())
      || byId.get(`req:${String(row.request_id || '').trim()}`);
    return due ? { ...row, expected_at: due } : row;
  });
}

/** SLA column: Breached with days vs Kissflow Deadline. */
export function leadSlaDisplay(
  row: AppRecordRow,
  now = new Date(),
): { primary: string; state: 'breached' | 'ok' | 'none' } {
  const deadline = leadDeadlineAt(row);
  if (!deadline) return { primary: '', state: 'none' };
  const days = leadSlaDayDelta(row, now);
  const breached = isLeadSlaBreached(row, now);
  if (breached) {
    if (days == null || days <= 0) return { primary: 'Breached · today', state: 'breached' };
    return {
      primary: `Breached · ${days} ${days === 1 ? 'day' : 'days'}`,
      state: 'breached',
    };
  }
  if (days == null || days >= 0) return { primary: 'Due today', state: 'ok' };
  const left = Math.abs(days);
  return { primary: left === 1 ? '1d left' : `${left}d left`, state: 'ok' };
}

function coerceIsoDate(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  const cleaned = String(raw).replace(/\s+Asia\/Kolkata$/i, '').trim();
  if (!cleaned) return null;
  const d = new Date(cleaned);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function leadItemId(raw: Record<string, unknown>): string {
  return String(
    raw._id
    || raw.Id
    || raw.id
    || raw.Lead_ID
    || raw.Lead_Id
    || raw.Lead_Number
    || raw.Instance_ID
    || '',
  ).trim();
}

function leadItemDeadline(raw: Record<string, unknown>): string | null {
  return coerceIsoDate(
    raw.Deadline
    ?? raw.deadline
    ?? raw.Latest_Followup_Date
    ?? raw.ExpectedAt
    ?? raw.Expected_At,
  );
}

function productionLeadApp(processId: string): KissflowApplication {
  const creds = REFEX_ENV_CONFIG.Production;
  return {
    id: 'lead-local-enrich',
    accountId: creds.accountId,
    appId: processId,
    subdomain: creds.subdomain,
    name: 'Lead Tracker',
    displayName: 'Lead Tracker',
    description: '',
    region: 'com',
    environment: 'Production',
    status: 'Active',
    processIds: [processId],
    dataformIds: [],
    boardIds: [],
    datasetIds: [],
    accessKeyId: creds.accessKeyId,
    accessKeySecret: creds.accessKeySecret,
    icon: '',
    owner: '',
    created: '',
    lastSync: '',
    connected: true,
    dataformsCount: 0,
    processesCount: 1,
    boardsCount: 0,
    templatesCount: 0,
    schedulersCount: 0,
  };
}

const LEAD_PROCESS_IDS = ['Lead_tracker_1_A00', 'Vindview_Sales_Management_A00'];

/**
 * Localhost enrichment: map Kissflow Deadline onto lean NE rows when expected_at is missing.
 */
export async function enrichLeadExpectedAtFromKissflow(
  rows: AppRecordRow[],
): Promise<AppRecordRow[]> {
  const list = rows || [];
  if (!list.length) return list;
  if (list.some((r) => r.expected_at)) return list;

  const creds = REFEX_ENV_CONFIG.Production;
  if (!creds.accessKeyId || !creds.accessKeySecret) return list;

  const byId = new Map<string, string>();
  for (const processId of LEAD_PROCESS_IDS) {
    const { items } = await fetchAllLeadItems(productionLeadApp(processId), processId);
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const id = leadItemId(raw);
      const due = leadItemDeadline(raw);
      if (id && due) byId.set(id, due);
    }
  }
  if (!byId.size) return list;

  return list.map((row) => {
    if (row.expected_at) return row;
    const id = String(row.id || row.request_id || '').trim();
    const due = byId.get(id);
    return due ? { ...row, expected_at: due } : row;
  });
}
