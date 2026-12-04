import type { AppRecordColumn, AppRecordRow } from '@/services/appRecordsApi';
import type { KissflowApplication } from '@/mocks/applications';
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

function leadClosedOrNow(row: AppRecordRow, now = new Date()): Date {
  const status = String(row.status || '').toLowerCase();
  if (status === 'closed' || status === 'rejected' || status === 'completed' || status === 'done') {
    const closed = row.closed_at || row.completed_at;
    if (closed) {
      const d = new Date(String(closed));
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return now;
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

/** True when Deadline passed before the lead closed (or now if still open). */
export function isLeadSlaBreached(row: AppRecordRow, now = new Date()): boolean {
  const deadline = leadDeadlineAt(row);
  if (!deadline) return false;
  return leadClosedOrNow(row, now).getTime() > deadline.getTime();
}

export function countLeadSlaBreached(rows: AppRecordRow[], now = new Date()): number {
  return (rows || []).filter((row) => isLeadSlaBreached(row, now)).length;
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
    return { primary: `Breached · ${days}d`, state: 'breached' };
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
