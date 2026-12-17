import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import EmbedDashboardHero from '@/components/feature/EmbedDashboardHero';
import EmbedKpiCard, { EMBED_ADOPTION_THEME, EMBED_KPI_THEMES, NE_KPI_GRID_CLASS, neKpiBalancedGridClass, neKpiSectionGridClass, neKpiSingleRowClass } from '@/components/feature/EmbedKpiCard';
import NeFinanceProcessCard from '@/components/feature/NeFinanceProcessCard';
import { resolveNeAppKind, type NeAppKind } from '@/lib/neKpiIcons';
import { NE_DASH_CLASS, NE_TYPE } from '@/lib/neDashType';
import EmbedAppRecordsTable from '@/components/feature/EmbedAppRecordsTable';
import { MisMobileRecordCard } from '@/components/feature/MisMobileCards';
import { buildEmbedDashboardPath, readEmbedReturnUrl, withEmbedParams } from '@/lib/embedMode';
import { ArrowLeft, Landmark, LayoutDashboard, Plane, Receipt, RefreshCw, Repeat, Sun, Wallet, XCircle } from 'lucide-react';
import {
  AlertCircle,
  CalendarCheck,
  AlertTriangle,
  ChevronDown,
  Loader2,
  Sparkles,
  Users,
  UserCheck,
} from 'lucide-react';
import { isBackendApiMode } from '@/services/backendApi';
import { loadDashboard } from '@/services/dashboardApi';
import { useAuth } from '@/hooks/AuthContext';
import {
  appDashboardQueryKey,
  loadApplicationAppUsers,
  loadApplicationDashboard,
  loadApplicationRoleUsers,
  readAppDashboardCache,
  readAppDashboardCacheSoft,
  refreshApplicationDashboardLive,
  type AppDashboardData,
  type AppDashboardUser,
} from '@/services/appDashboardApi';
import type { KissflowApplication } from '@/mocks/applications';
import { resolveBackendApplicationId } from '@/services/applicationsApi';
import {
  buildMisUsersFromRecords,
  buildPmProjectState,
  companyCountsFromRecords,
  departmentCountsFromRecords,
  countPmPortfolio,
  countTodayActivity,
  entityCountsFromRecords,
  emsCompanyOptionsFromRecords,
  expenseClaimEntity,
  userMatchesEmsCompanyKey,
  filterAppRecords,
  leadWebsiteMatchesEntity,
  leadEntityCounts,
  leadUsersOnRecords,
  websiteCountsFromRecords,
  ensureFilterOption,
  filterOptionMatches,
  uniqueUsersForFilter,
  mergeRosterWithTicketCounts,
  misEligibleUsers,
  overlayRosterSignIn,
  listPmProjectRows,
  pmRowMatchesPack,
  unionRosterWithTicketUsers,
  stampAppUsersWithCompanyFromRecords,
  stampRecordsWithAssigneeCompany,
  summarizeAppRecords,
  type PmPackKind,
  type PmPackMetric,
  type RecordKpiFocus,
} from '@/lib/appDashboardClientFilter';
import { countItsmSlaBreached, isItsmSlaBreached, itsmSlaBreachAt, ITSM_CEO_RECORD_COLUMNS } from '@/lib/itsmRecordDisplay';
import { countEmsSlaBreached, EMS_DASH_COLUMNS, isEmsSlaBreached } from '@/lib/emsRecordDisplay';
import { countTravelDeadlineSlaBreached, isTravelDeadlineSlaBreached, isTravelDeadlineSlaProcess, travelDeadlineDueMs, travelColumnsForPack, travelPublicId, type TravelPackKind } from '@/lib/travelRecordDisplay';
import { countTravelAirSlaBreached, isTravelAirSlaBreached } from '@/lib/travelAirSla';
import { countPmSla, isPmSlaBreached, PM_DASH_COLUMNS, type PmSlaReport } from '@/lib/pmSla';
import {
  countSolarSlaBreached,
  isSolarSlaBreached,
  solarDeadlineAt,
  SOLAR_DASH_COLUMNS,
  solarPackCountsFromRecords,
  solarRowMatchesPack,
} from '@/lib/solarCategory';
import { countP2pSlaBreached, isP2pSlaBreached, p2pDeadlineAt, P2P_DASH_COLUMNS, stampP2pDeadlinesFromMirror } from '@/lib/p2pSla';
import { countLeadSlaBreached, isLeadSlaBreached, leadDeadlineAt, LEAD_DASH_COLUMNS, stampLeadDeadlinesFromMirror } from '@/lib/leadSla';
import { mergeLeadWebsiteFilterOptions } from '@/services/leadReport';
import { DASHBOARD_VERSION } from '@/lib/dashboardVersion';
import { displayDashCount, displayWhen } from '@/lib/dashboardEmpty';
import { compactMisName, looksLikeKissflowUserId, normalizeItsmPersonLabel, personDedupeKey } from '@/lib/personName';
import {
  buildEntityBucketOptions,
  buildRefexCompanyOptions,
  companiesForEntityBucket,
  companyBelongsToEntity,
  companyIdFromLabel,
  isEntityBucketLabel,
  itsmCompaniesForEntity,
  resolveCompanyIdFromText,
  normalizeCompanyText,
  sortCompanyFilterOptions,
  travelCompanyMatchesEntity,
  travelEntityCompanyCatalog,
  travelUserInCompanyScope,
  userMatchesClaimCompanies,
  userMatchesCompanyFilter,
} from '@/lib/refexCompanies';
import {
  loadApplicationRecordInventory,
  type AppRecordColumn,
  type AppRecordRow,
} from '@/services/appRecordsApi';
import ExecutiveDateFilterBar, { CARD_BORDER, MUTED } from '@/components/feature/ExecutiveDateFilterBar';
import DashboardLoadingOverlay from '@/components/feature/DashboardLoadingOverlay';
import AdoptionReportCard, { ADOPTION_REPORT_ID } from '@/components/feature/AdoptionReportCard';
import TravelUserUsageReport, { TRAVEL_USAGE_REPORT_ID } from '@/components/feature/TravelUserUsageReport';
import ItsmTopIssueUsersCard, {
  ITSM_TOP_INCIDENT_USERS_ID,
  ITSM_TOP_SR_USERS_ID,
  itsmTopUserOverallKey,
  type ItsmIssueDrillMetric,
} from '@/components/feature/ItsmTopIssueUsersCard';
import ItsmRecurringIssuesCard, {
  ITSM_RECURRING_ISSUES_ID,
  itsmRecurringMonthDrillKey,
} from '@/components/feature/ItsmRecurringIssuesCard';
import { adoptionCounts, type AdoptionFocus } from '@/lib/adoptionReport';
import { uniqueUsagePeople } from '@/lib/travelUserUsage';
import {
  buildItsmRecurringUserTable,
  buildItsmTopIssueUsers,
  filterItsmByTicketKind,
  type ItsmIssueFace,
  type ItsmRecurringMonth,
  type ItsmRecurringTableRow,
  type ItsmTopIssueUser,
} from '@/lib/itsmTopIssueUsers';
import {
  currentIstYear,
  istTodayYmd,
  resolveDateScope,
  type DatePresetId,
} from '@/lib/executiveDateFilters';

const MIS_USERS_REPORT_ID = 'ne-mis-users-report';

function isSignedInTodayIst(lastSignIn: string | null | undefined): boolean {
  if (!lastSignIn) return false;
  try {
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(lastSignIn));
    return day === istTodayYmd();
  } catch {
    return false;
  }
}

function formatMisUserName(user: {
  user_name?: string | null;
  is_active?: boolean;
  active_status?: string | null;
}): string {
  const name = String(user.user_name || '').trim() || 'Unknown';
  const status = String(user.active_status || '').toLowerCase();
  const inactive = user.is_active === false || status === 'inactive' || status.includes('inactive');
  return inactive ? `${name} (InActive)` : name;
}

function misUserLoginDisplay(
  user: {
    last_sign_in?: string | null;
    ever_logged_in?: boolean;
    is_active?: boolean;
    active_status?: string | null;
  },
  formatWhen: (v: string) => string,
) {
  const last = user.last_sign_in;
  if (last) {
    const signedToday = isSignedInTodayIst(last);
    return {
      inactive: !signedToday,
      text: formatWhen(last),
      signedToday,
    };
  }
  return { inactive: true, text: '-', signedToday: false };
}

function isSolarApplicationId(id: string) {
  return /solar|technician_reimbursement|reinvestment|site_expense/i.test(String(id || ''));
}

type Props = {
  app: KissflowApplication;
  /** Refexone embed shell — hide hints and extra metadata */
  embed?: boolean;
  /** Bumped by parent header Refresh — reloads incremental cache (does not wait on Kissflow). */
  refreshNonce?: number;
  onRefreshingChange?: (busy: boolean) => void;
};

const OPEN_COLOR = '#D4A574';
const CLOSED_COLOR = '#5BA88A';
const REJECTED_COLOR = '#C97B8C';
/** Dashboard Records table — KPI / pack clicks scroll here. */
const APP_RECORDS_SECTION_ID = 'ne-app-records';

function scrollToAppRecords() {
  const run = () => {
    document.getElementById(APP_RECORDS_SECTION_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // Wait for pack-filter remount + layout so the table is in the final place.
  window.requestAnimationFrame(() => {
    run();
    window.setTimeout(run, 120);
  });
}

function closureRatioPct(open: number, closed: number): number {
  const den = open + closed;
  return den > 0 ? Math.round((closed / den) * 1000) / 10 : 0;
}

function currentIstMonth(): number {
  try {
    return Number(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', month: 'numeric' }).format(new Date()),
    );
  } catch {
    return new Date().getMonth() + 1;
  }
}

function leadUsageOverdue(row: AppRecordRow, cutoffMs: number): boolean {
  return isLeadSlaBreached(row, new Date(cutoffMs));
}

const USAGE_STATUS_STEP = /^(inprogress|in progress|open|pending|draft|completed|rejected|withdrawn|closed|done)$/i;

function usageTaskTitle(row: AppRecordRow, fallback: string) {
  const id = String(row.request_id || row.id || fallback).trim();
  const step = String(row.current_step || row.status_raw || '').trim();
  const stepLabel = step && step !== '—' && !USAGE_STATUS_STEP.test(step) ? step : '';
  const subject = String(row.subject || '').trim();
  const title = stepLabel ? `${id} · ${stepLabel}` : id;
  const detail = subject && subject.toLowerCase() !== id.toLowerCase() && subject.toLowerCase() !== stepLabel.toLowerCase()
    ? subject
    : '';
  return { title, detail };
}

function leadUsageTask(row: AppRecordRow, overdue: boolean) {
  const deadline = leadDeadlineAt(row);
  return {
    ...usageTaskTitle(row, 'Lead'),
    overdueSince: overdue && deadline ? deadline.toISOString() : null,
  };
}

function emsUsageTask(row: AppRecordRow, overdue: boolean) {
  const raw = row.expected_at ?? row.deadline ?? row.Deadline;
  const due = raw ? new Date(String(raw)) : null;
  return {
    ...usageTaskTitle(row, 'Claim'),
    overdueSince: overdue && due && !Number.isNaN(due.getTime()) ? due.toISOString() : null,
  };
}

function p2pUsageOverdue(row: AppRecordRow, cutoffMs: number): boolean {
  return isP2pSlaBreached(row, new Date(cutoffMs));
}

function p2pUsageTask(row: AppRecordRow, overdue: boolean) {
  const deadline = p2pDeadlineAt(row);
  return {
    ...usageTaskTitle(row, 'Document'),
    overdueSince: overdue && deadline ? deadline.toISOString() : null,
  };
}

function pmUsageDue(row: AppRecordRow): Date | null {
  const raw = row.expected_at ?? row.end_date ?? row.End_Date ?? row.fetch_End_date ?? row.deadline ?? row.sla_deadline;
  if (!raw) return null;
  const due = new Date(String(raw));
  return Number.isNaN(due.getTime()) ? null : due;
}

function pmUsageOverdue(row: AppRecordRow, cutoffMs: number): boolean {
  return isPmSlaBreached(row, cutoffMs);
}

function pmUsageTask(row: AppRecordRow, overdue: boolean) {
  const deadline = pmUsageDue(row);
  return {
    ...usageTaskTitle(row, 'Task'),
    overdueSince: overdue && deadline ? deadline.toISOString() : null,
  };
}

function travelUsageOverdue(row: AppRecordRow, cutoffMs: number): boolean {
  if (isTravelDeadlineSlaProcess(row.process_id)) return isTravelDeadlineSlaBreached(row, cutoffMs);
  return isTravelAirSlaBreached(row);
}

function travelUsageDue(row: AppRecordRow): Date | null {
  if (isTravelDeadlineSlaProcess(row.process_id)) {
    const due = travelDeadlineDueMs(row);
    return Number.isFinite(due) ? new Date(due) : null;
  }
  const depart = row.departure_date ? new Date(String(row.departure_date)) : null;
  return depart && !Number.isNaN(depart.getTime()) ? depart : null;
}

function travelUsageTask(row: AppRecordRow, overdue: boolean) {
  const deadline = travelUsageDue(row);
  return {
    ...usageTaskTitle({ ...row, request_id: travelPublicId(row) }, 'Request'),
    overdueSince: overdue && deadline ? deadline.toISOString() : null,
  };
}

function solarUsageTask(row: AppRecordRow, overdue: boolean) {
  const deadline = solarDeadlineAt(row);
  return {
    ...usageTaskTitle(row, 'Claim'),
    overdueSince: overdue && deadline ? deadline.toISOString() : null,
  };
}

function itsmUsageOverdue(row: AppRecordRow, cutoffMs: number): boolean {
  return isItsmSlaBreached(row, new Date(cutoffMs));
}

function itsmUsageTask(row: AppRecordRow, overdue: boolean) {
  const breach = overdue ? itsmSlaBreachAt(row, new Date('2099-01-01T00:00:00Z')) : null;
  return {
    ...usageTaskTitle(row, 'Ticket'),
    overdueSince: breach ? breach.toISOString() : null,
  };
}

function misPersonKey(u: AppDashboardUser): string {
  const mail = String(u.email || '').trim().toLowerCase();
  if (mail.includes('@')) return `email:${mail}`;
  const parts = String(u.user_name || u.user_id || '').trim().toLowerCase()
    .replace(/\./g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  while (parts.length > 1 && parts[parts.length - 1].length === 1) parts.pop();
  const compact = parts.join('');
  return compact.length >= 3 ? `name:${compact}` : `raw:${compact}`;
}

/** Expense Management role roster: one person per Kissflow user id, no email/name collapse. */
function emsRoleUsers(rows: AppDashboardUser[]): AppDashboardUser[] {
  const map = new Map<string, AppDashboardUser>();
  for (const u of rows || []) {
    const id = String(u.user_id || '').trim();
    const name = normalizeItsmPersonLabel(String(u.user_name || '').trim());
    if (!id || !name) continue;
    if (!map.has(id)) map.set(id, { ...u, user_id: id, user_name: name });
  }
  return [...map.values()];
}

function mergeDashboardUsers(rows: AppDashboardUser[]): AppDashboardUser[] {
  const map = new Map<string, AppDashboardUser>();
  for (const u of rows) {
    const key = misPersonKey(u);
    const open = Number(u.open ?? u.pending ?? 0);
    const closed = Number(u.closed ?? u.completed ?? 0);
    const rejected = Number(u.rejected ?? 0);
    const hit = map.get(key);
    if (!hit) {
      map.set(key, { ...u, open, closed, rejected, total: open + closed + rejected });
      continue;
    }
    hit.open = Number(hit.open ?? 0) + open;
    hit.closed = Number(hit.closed ?? 0) + closed;
    hit.rejected = Number(hit.rejected ?? 0) + rejected;
    hit.total = Number(hit.open) + Number(hit.closed) + Number(hit.rejected);
    const name = String(u.user_name || '').trim();
    if (name.length > String(hit.user_name || '').length) hit.user_name = name;
    if (u.email && !hit.email) hit.email = u.email;
    if (u.user_id && !hit.user_id) hit.user_id = u.user_id;
    if (u.last_sign_in && (!hit.last_sign_in || new Date(u.last_sign_in) > new Date(hit.last_sign_in))) {
      hit.last_sign_in = u.last_sign_in;
    }
    if (u.ever_logged_in) hit.ever_logged_in = true;
    if (u.is_active != null) hit.is_active = u.is_active;
    if (u.active_status) hit.active_status = u.active_status;
  }
  return [...map.values()].map((u) => ({
    ...u,
    user_name: normalizeItsmPersonLabel(u.user_name),
  }));
}

function userMatchesFilter(u: AppDashboardUser, userFilter: string): boolean {
  if (!userFilter || userFilter === 'all') return true;
  const sel = userFilter.toLowerCase();
  const id = String(u.user_id || u.user_name).toLowerCase();
  const have = personDedupeKey(u.user_name);
  const want = personDedupeKey(userFilter);
  if (have && want && (have === want || have.includes(want) || want.includes(have))) return true;
  return id === sel || id.includes(sel) || sel.includes(id);
}

function sumUserKpis(users: AppDashboardUser[]) {
  let open = 0;
  let closed = 0;
  let rejected = 0;
  for (const u of users) {
    open += Number(u.open ?? u.pending ?? 0);
    closed += Number(u.closed ?? u.completed ?? 0);
    rejected += Number(u.rejected ?? 0);
  }
  return { total: open + closed + rejected, open, closed, rejected };
}

function sortByClosedDesc<T extends { open?: number; closed?: number; pending?: number; completed?: number; total?: number }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    const ac = Number(a.closed ?? a.completed ?? 0);
    const bc = Number(b.closed ?? b.completed ?? 0);
    if (bc !== ac) return bc - ac;
    const ao = Number(a.open ?? a.pending ?? 0);
    const bo = Number(b.open ?? b.pending ?? 0);
    if (bo !== ao) return bo - ao;
    return Number(b.total || 0) - Number(a.total || 0);
  });
}

function sortByClosureRatio<T extends { open?: number; closed?: number; pending?: number; completed?: number; total?: number }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    const ao = Number(a.open ?? a.pending ?? 0);
    const ac = Number(a.closed ?? a.completed ?? 0);
    const bo = Number(b.open ?? b.pending ?? 0);
    const bc = Number(b.closed ?? b.completed ?? 0);
    const ra = closureRatioPct(ao, ac);
    const rb = closureRatioPct(bo, bc);
    if (rb !== ra) return rb - ra;
    return Number(b.total || 0) - Number(a.total || 0);
  });
}

function formatWhen(value: string | null | undefined): string {
  return displayWhen(value);
}

function DashboardCard({
  id,
  title,
  children,
  className = '',
  right,
  embed = false,
  collapsible = false,
  open = true,
  onToggle,
}: {
  id?: string;
  title: string;
  children: ReactNode;
  className?: string;
  right?: ReactNode;
  embed?: boolean;
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
}) {
  return (
    <div
      id={id}
      className={`flex flex-col p-5 ${
        embed
          ? 'rounded-xl border border-slate-100 bg-white shadow-[0_4px_18px_rgba(112,144,176,0.12)]'
          : `rounded-2xl bg-white shadow-sm ${className}`
      } ${embed ? className : ''}`}
      style={embed ? undefined : { border: `1px solid ${CARD_BORDER}` }}
    >
      <div className={`flex items-center justify-between gap-2 ${open ? 'mb-4' : ''}`}>
        {collapsible ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
          >
            <h3 className={NE_TYPE.sectionTitle}>{title}</h3>
            <span className="flex shrink-0 items-center gap-2">
              {right}
              <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
            </span>
          </button>
        ) : (
          <>
            <h3 className={NE_TYPE.sectionTitle}>{title}</h3>
            {right}
          </>
        )}
      </div>
      {open ? <div className="min-h-0 flex-1">{children}</div> : null}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  styleIndex = 0,
  active = false,
  onClick,
  appKind,
  iconContext,
  valueFormat = 'count',
}: {
  label: string;
  value: number;
  sub?: string;
  styleIndex?: number;
  embed?: boolean;
  active?: boolean;
  onClick?: () => void;
  appKind?: NeAppKind;
  iconContext?: string;
  valueFormat?: 'count' | 'inr';
}) {
  return (
    <EmbedKpiCard
      label={label}
      value={value}
      sub={sub}
      styleIndex={styleIndex}
      appKind={appKind}
      iconContext={iconContext}
      active={active}
      onClick={onClick}
      valueFormat={valueFormat}
    />
  );
}

type P2pDocRow = {
  key: string;
  title: string;
  short: 'PO' | 'PR';
  total: number;
  open: number;
  closed: number;
  rejected: number;
};

type P2pPackKind = 'purchase_orders' | 'purchase_requests';
type P2pPackMetric = 'total' | 'open' | 'closed' | 'rejected';

function p2pDocShort(row: { key: string; title: string }): 'PO' | 'PR' {
  const hay = `${row.key} ${row.title}`.toLowerCase();
  if (hay.includes('purchase_order') || hay.includes('purchase order') || /\bpo\b/.test(hay)) return 'PO';
  return 'PR';
}

function p2pPackKindFromRow(row: { key: string; short: 'PO' | 'PR' }): P2pPackKind {
  return row.short === 'PO' || /purchase_order/i.test(row.key) ? 'purchase_orders' : 'purchase_requests';
}

function p2pRowMatchesPack(row: { process_id?: string | null; subject?: string | null }, pack: P2pPackKind): boolean {
  const hay = `${row.process_id || ''} ${row.subject || ''}`.toLowerCase();
  if (pack === 'purchase_orders') {
    return hay.includes('purchase_order') || hay.includes('purchase order') || /(^|[^a-z])po([^a-z]|$)/.test(hay);
  }
  return hay.includes('purchase_request') || hay.includes('purchase requisition') || /(^|[^a-z])pr([^a-z]|$)/.test(hay);
}

function sumRecordAmount(rows: Array<{ amount?: number | null; status?: string }>, status?: string) {
  return rows.reduce((sum, row) => {
    if (status && String(row.status || '').toLowerCase() !== status) return sum;
    const n = Number(row.amount);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);
}

type TravelPackMetric = 'total' | 'open' | 'closed' | 'amount' | 'sla_breached';
type SolarPackKind = 'operation' | 'finance';
type SolarPackMetric = 'open' | 'closed' | 'rejected';

const TRAVEL_PROCESS_SECTIONS = [
  { kind: 'booking' as const, title: 'Travel Booking', match: /travel_management|travel booking|travel request/i, icon: Plane, styleIndex: 0 },
  { kind: 'advance' as const, title: 'Travel Advance', match: /advance_payment|travel advance/i, icon: Wallet, styleIndex: 1 },
  { kind: 'expense' as const, title: 'Travel Expense', match: /expense_management|amount claimed|travel expense|expense/i, icon: Receipt, styleIndex: 2 },
];

function claimsSub(count: number) {
  const n = displayDashCount(count);
  return `${n.toLocaleString('en-IN')} ${n === 1 ? 'claim' : 'claims'}`;
}

function requestsSub(count: number) {
  const n = displayDashCount(count);
  return `${n.toLocaleString('en-IN')} ${n === 1 ? 'request' : 'requests'}`;
}

function countByStatus(rows: Array<{ status?: string }>, status: string) {
  return rows.filter((row) => String(row.status || '').toLowerCase() === status).length;
}

function PmSection({
  title,
  hint,
  cards,
  appKind,
}: {
  title: string;
  hint?: string;
  cards: Array<{
    label: string;
    value: number;
    styleIndex: number;
    active?: boolean;
    onClick?: () => void;
    valueFormat?: 'count' | 'inr';
    sub?: string;
  }>;
  appKind?: NeAppKind;
}) {
  return (
    <div className="space-y-2">
      <div>
        <p className={NE_TYPE.sectionTitle}>{title}</p>
        {hint ? <p className={`mt-0.5 ${NE_TYPE.meta}`}>{hint}</p> : null}
      </div>
      <div className={cards.length === 5 ? NE_KPI_GRID_CLASS : neKpiSectionGridClass(cards.length)}>
        {cards.map((card) => (
          <KpiCard
            key={card.label}
            label={card.label}
            value={displayDashCount(card.value)}
            sub={card.sub}
            styleIndex={card.styleIndex}
            embed
            appKind={appKind}
            iconContext={title}
            active={card.active}
            onClick={card.onClick}
            valueFormat={card.valueFormat}
          />
        ))}
      </div>
    </div>
  );
}

const PM_PAGE_PACKS = ['projects', 'tasks', 'individual', 'subtasks'] as const;
const PM_PAGE_METRICS = ['total', 'open', 'closed', 'sla_breached', 'at_risk', 'projects_overdue'] as const;

function pmDashPageTitle(pack: string, metric: string): string {
  const titles: Record<string, string> = {
    'today:opened': 'Opened today',
    'today:closed': 'Closed today',
    'projects:total': 'Total projects',
    'projects:open': 'Projects in progress',
    'projects:closed': 'Completed projects',
    'projects:projects_overdue': 'Overdue projects',
    'tasks:total': 'Total tasks',
    'tasks:open': 'Tasks in progress',
    'tasks:closed': 'Completed tasks',
    'tasks:sla_breached': 'SLA breached tasks',
    'tasks:at_risk': 'Tasks at risk',
    'individual:total': 'Total individual tasks',
    'individual:open': 'Individual tasks in progress',
    'individual:closed': 'Completed individual tasks',
    'subtasks:total': 'Total sub-tasks',
    'subtasks:open': 'Sub-tasks in progress',
    'subtasks:closed': 'Completed sub-tasks',
    'subtasks:sla_breached': 'SLA breached sub-tasks',
    'users:': 'Users',
    'adoption:ever': 'Adoption overall',
    'adoption:today': 'Adoption today',
    'signed:today': 'Signed in today',
  };
  return titles[`${pack}:${metric}`] || 'Project Management';
}

type PmDashPage =
  | { kind: 'pack'; key: PmPackKind; metric: PmPackMetric; title: string }
  | { kind: 'today'; metric: 'opened' | 'closed'; title: string }
  | { kind: 'users'; title: string }
  | { kind: 'adoption'; focus: 'ever' | 'today'; title: string }
  | { kind: 'signed'; title: string };

function readPmDashPage(params: URLSearchParams): PmDashPage | null {
  const pack = params.get('pm') || '';
  const metric = params.get('metric') || '';
  if (!pack) return null;
  if (pack === 'users') return { kind: 'users', title: pmDashPageTitle('users', '') };
  if (pack === 'signed') return { kind: 'signed', title: pmDashPageTitle('signed', 'today') };
  if (pack === 'adoption' && (metric === 'ever' || metric === 'today')) {
    return { kind: 'adoption', focus: metric, title: pmDashPageTitle('adoption', metric) };
  }
  if (pack === 'today' && (metric === 'opened' || metric === 'closed')) {
    return { kind: 'today', metric, title: pmDashPageTitle('today', metric) };
  }
  if (
    (PM_PAGE_PACKS as readonly string[]).includes(pack)
    && (PM_PAGE_METRICS as readonly string[]).includes(metric)
  ) {
    if (pack === 'projects' && (metric === 'sla_breached' || metric === 'at_risk')) return null;
    if (pack !== 'projects' && metric === 'projects_overdue') return null;
    if ((pack === 'individual' || pack === 'subtasks') && metric === 'at_risk') return null;
    if (pack === 'individual' && metric === 'sla_breached') return null;
    return {
      kind: 'pack',
      key: pack as PmPackKind,
      metric: metric as PmPackMetric,
      title: pmDashPageTitle(pack, metric),
    };
  }
  return null;
}

export default function AppDashboardTab({ app, embed = false, refreshNonce = 0, onRefreshingChange }: Props) {
  const appId = resolveBackendApplicationId(app);
  const appKind = resolveNeAppKind(appId, app?.displayName || app?.name);
  const navigate = useNavigate();
  const { id: routeAppId } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const embedReturnTo = readEmbedReturnUrl(searchParams);
  const { isAdmin } = useAuth();
  const [entity, setEntity] = useState('all');
  const [company, setCompany] = useState('all');
  const [department, setDepartment] = useState('all');
  const [userFilter, setUserFilter] = useState('all');
  /** Top users / Recurring drill — Requester Name (not MIS User / assignee). */
  const [recordsRequester, setRecordsRequester] = useState<string | null>(null);
  const [period, setPeriod] = useState<DatePresetId>('fy');
  const [calendarYear, setCalendarYear] = useState(() => currentIstYear());
  const [calendarMonth, setCalendarMonth] = useState(() => currentIstMonth());
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [kpiFocus, setKpiFocus] = useState<RecordKpiFocus | null>(null);
  const [travelPackFocus, setTravelPackFocus] = useState<{ key: TravelPackKind; metric: TravelPackMetric } | null>(null);
  const [solarPackFocus, setSolarPackFocus] = useState<{ key: SolarPackKind; metric: SolarPackMetric } | null>(null);
  const [pmPackFocus, setPmPackFocus] = useState<{ key: PmPackKind; metric: PmPackMetric } | null>(null);
  const [pmExcludeBot, setPmExcludeBot] = useState(false);
  const [p2pPackFocus, setP2pPackFocus] = useState<{ key: P2pPackKind; metric: P2pPackMetric } | null>(null);
  const [adoptionFocus, setAdoptionFocus] = useState<AdoptionFocus>('all');
  const [adoptionOpen, setAdoptionOpen] = useState(false);
  const [usageReportOpen, setUsageReportOpen] = useState(false);
  /** Adoption cards (Lead / ITSM / EMS / P2P / …) use APP_ROLE roster; leadAdoptionList kept for legacy MIS drill paths. */
  const [leadAdoptionList, setLeadAdoptionList] = useState<'mis' | 'roster'>('roster');
  const [topIssueUsersFocus, setTopIssueUsersFocus] = useState<'sr' | 'incident' | null>(null);
  const [topIssueDrillKey, setTopIssueDrillKey] = useState<string | null>(null);
  const [topIssueDrillMetric, setTopIssueDrillMetric] = useState<ItsmIssueDrillMetric | null>(null);
  const [recurringIssuesOpen, setRecurringIssuesOpen] = useState(false);
  const [recurringDrillKey, setRecurringDrillKey] = useState<string | null>(null);
  const [recurringDrillMetric, setRecurringDrillMetric] = useState<ItsmIssueDrillMetric | null>(null);
  const [recurringMonthFocus, setRecurringMonthFocus] = useState<ItsmRecurringMonth | null>(null);
  const [ticketIssueFocus, setTicketIssueFocus] = useState<{ key: string; label: string } | null>(null);
  const [recordsStatus, setRecordsStatus] = useState('all');
  const [misScopedRecords, setMisScopedRecords] = useState<AppRecordRow[] | null>(null);
  const [userPage, setUserPage] = useState(0);
  const [usersOpen, setUsersOpen] = useState(false);
  const misSectionRef = useRef<HTMLDivElement>(null);
  const refreshGenRef = useRef(0);
  const travelSignInRetryRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AppDashboardData | null>(null);
  const [recordInventory, setRecordInventory] = useState<AppRecordRow[]>([]);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [recordsColumns, setRecordsColumns] = useState<AppRecordColumn[]>([]);
  const [recordsDataSource, setRecordsDataSource] = useState<string | undefined>();
  const inventoryReadyRef = useRef(false);
  const inventoryGenRef = useRef(0);
  const [fallbackAppUsers, setFallbackAppUsers] = useState<AppDashboardUser[]>([]);
  /** Expense, Travel, Lead, IT Help Desk, Solar, and Procurement to Pay APP_ROLE totals from the workspace overview (filter = total, card = adopted). */
  const [rosterAppTotals, setRosterAppTotals] = useState<{ total: number; adopted: number; rate: number; today: number } | null>(null);

  const resolvedDates = useMemo(
    () => resolveDateScope({ period, calendarYear, calendarMonth, dateFrom, dateTo }),
    [period, calendarYear, calendarMonth, dateFrom, dateTo],
  );

  const refresh = useCallback(
    async (forceRefresh = false) => {
      if (!isBackendApiMode() || !appId) {
        setError(!appId ? 'Missing application id' : 'Backend API mode is required');
        return;
      }

      const gen = ++refreshGenRef.current;
      const environment = (app.environment as 'production' | 'development') || 'production';

      if (forceRefresh) {
        setRefreshing(true);
        onRefreshingChange?.(true);
        setError('');
      }

      try {
        const baseKey = appDashboardQueryKey({
          environment,
          period: 'all',
        });
        const painted = readAppDashboardCache(appId, baseKey, { allowStale: true })
          ?? readAppDashboardCacheSoft(appId);
        if (painted) {
          setData(painted);
          setLoading(false);
        } else if (!forceRefresh) {
          setLoading(true);
        }

        const isSolarApp = isSolarApplicationId(appId);
        const isPmApp = /project_management|project_tracker/i.test(appId || '');
        const cachedPmEmpty = Boolean(
          isPmApp
          && painted
          && !(Number(painted?.portfolio?.tasks_total || 0) + Number(painted?.portfolio?.projects_total || 0)
            + Number(painted?.portfolio?.subtasks_total || 0)),
        );

        // Always mirror/cache-first. Never fall through to slow full SQL (preferCache:false).
        // Keep showing painted stale data if network revalidate fails.
        let result;
        try {
          result = await loadApplicationDashboard({
            applicationId: appId,
            environment,
            period: 'all',
            // Revalidate network, but keep client soft-cache paint above.
            skipCache: Boolean(forceRefresh),
            preferCache: true,
          });
        } catch (firstErr) {
          if (painted) {
            result = { data: painted };
          } else if (isSolarApp || isPmApp) {
            // One more mirror/stale attempt — still not live Kissflow / full SQL.
            result = await loadApplicationDashboard({
              applicationId: appId,
              environment,
              period: 'all',
              skipCache: true,
              preferCache: true,
            }).catch(() => {
              throw firstErr;
            });
          } else {
            throw firstErr;
          }
        }
        if (gen !== refreshGenRef.current) return;
        let base = result.data;
        const incomingPmEmpty = !Number(base?.portfolio?.tasks_total || 0)
          && !Number(base?.portfolio?.projects_total || 0)
          && !Number(base?.portfolio?.subtasks_total || 0);
        if (isPmApp && incomingPmEmpty && (!painted || cachedPmEmpty)) {
          const retry = await loadApplicationDashboard({
            applicationId: appId,
            environment,
            period: 'all',
            skipCache: true,
            preferCache: true,
          }).catch(() => null);
          if (gen !== refreshGenRef.current) return;
          if (retry?.data) base = retry.data;
          else if (painted) base = painted;
        }

        // A cached travel payload can have ticket KPIs and zero last_sign_in flags.
        // That zeros the MIS Users card. Revalidate once so assignees keep their Kissflow login.
        const travelApp = /travel|expense_and_travel/i.test(appId || '');
        const rowsHaveSignIn = (rows?: AppDashboardUser[]) => (
          (rows || []).some((u) => Boolean(u?.last_sign_in) || u?.ever_logged_in === true)
        );
        if (
          travelApp
          && base
          && !rowsHaveSignIn(base.users)
          && !rowsHaveSignIn(base.app_users)
          && !travelSignInRetryRef.current
        ) {
          travelSignInRetryRef.current = true;
          const retry = await loadApplicationDashboard({
            applicationId: appId,
            environment,
            period: 'all',
            skipCache: true,
            preferCache: true,
          }).catch(() => null);
          if (gen !== refreshGenRef.current) return;
          if (retry?.data && (rowsHaveSignIn(retry.data.users) || rowsHaveSignIn(retry.data.app_users))) {
            base = retry.data;
          }
        }

        if (base) setData(base);
        setLoading(false);
        setRefreshing(false);
        onRefreshingChange?.(false);

        // Admin Refresh: live Kissflow in background only — UI already shows mirror/cache.
        if (forceRefresh && isAdmin && !embed) {
          void refreshApplicationDashboardLive({ applicationId: appId, environment })
            .then(() => loadApplicationDashboard({
              applicationId: appId,
              environment,
              period: 'all',
              skipCache: true,
              preferCache: true,
            }))
            .then((after) => {
              if (gen !== refreshGenRef.current || !after?.data) return;
              setData(after.data);
            })
            .catch(() => undefined);
        }

        const keepsRoleRoster = appKind === 'lead'
          || appKind === 'pm'
          || appKind === 'itsm'
          || appKind === 'travel'
          || appKind === 'solar'
          || appKind === 'p2p'
          || (appKind === 'expense' && !/travel|expense_and_travel/i.test(appId || ''));
        if (!keepsRoleRoster && !base?.app_users?.length) {
          void loadApplicationAppUsers({ applicationId: appId, environment }).then((roster) => {
            if (gen !== refreshGenRef.current) return;
            setFallbackAppUsers(roster);
          });
        } else if (!keepsRoleRoster) {
          setFallbackAppUsers([]);
        }
      } catch (err) {
        if (gen === refreshGenRef.current) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (gen === refreshGenRef.current) {
          setLoading(false);
          setRefreshing(false);
          onRefreshingChange?.(false);
        }
      }
    },
    [app, appId, appKind, embed, isAdmin, onRefreshingChange],
  );

  useEffect(() => {
    const usesOverviewRoster = appKind === 'travel'
      || appKind === 'lead'
      || appKind === 'pm'
      || appKind === 'itsm'
      || appKind === 'solar'
      || appKind === 'p2p'
      || (appKind === 'expense' && !/travel|expense_and_travel/i.test(appId || ''));
    if (!isBackendApiMode() || !usesOverviewRoster) {
      setRosterAppTotals(null);
      return;
    }
    let cancelled = false;
    void loadDashboard('production', { live: false }).then((result) => {
      if (cancelled || !result.ok || !result.data) return;
      const needle = appId.replace(/^(production|development)-/i, '');
      const match = result.data.applications.find((row) => (
        String(row.application_id || '').replace(/^(production|development)-/i, '') === needle
      ));
      const total = Number(match?.metrics.total_users || 0);
      const rate = Number(match?.metrics.sign_in_rate_overall || 0);
      const today = Number(match?.metrics.sign_in_today || 0);
      const adopted = total > 0 ? Math.round((total * rate) / 100) : 0;
      setRosterAppTotals({ total, adopted, rate, today });
    });
    return () => {
      cancelled = true;
    };
  }, [appId, appKind]);

  useEffect(() => {
    const wantsRoleRoster = appKind === 'lead'
      || appKind === 'pm'
      || appKind === 'itsm'
      || appKind === 'travel'
      || appKind === 'solar'
      || appKind === 'p2p'
      || (appKind === 'expense' && !/travel|expense_and_travel/i.test(appId || ''));
    if (!isBackendApiMode() || !appId || !wantsRoleRoster) return;
    let cancelled = false;
    const environment = (app.environment as 'production' | 'development') || 'production';
    void loadApplicationRoleUsers({ applicationId: appId, environment }).then((roster) => {
      if (!cancelled) setFallbackAppUsers(roster);
    });
    return () => {
      cancelled = true;
    };
  }, [app.environment, appId, appKind]);

  const loadInventory = useCallback(
    async (forceRefresh = false, opts: { silent?: boolean } = {}) => {
      if (!isBackendApiMode() || !appId) {
        setInventoryLoading(false);
        return;
      }
      const silent = Boolean(opts.silent);
      const gen = inventoryGenRef.current;
      const environment = (app.environment as 'production' | 'development') || 'production';
      // Keep previous MIS rows visible while revalidating — never blank the table for live API.
      if (!silent && !inventoryReadyRef.current) setInventoryLoading(true);
      const inv = await loadApplicationRecordInventory({
        applicationId: appId,
        environment,
        // Stale-while-revalidate: show client cache first, then mirror network.
        skipCache: false,
        preferStale: true,
        revalidate: forceRefresh || !inventoryReadyRef.current,
        forceLive: false,
        onRevalidated: (next) => {
          if (gen !== inventoryGenRef.current) return;
          inventoryReadyRef.current = true;
          setRecordInventory(next.items);
          setRecordsColumns(next.columns);
          setRecordsDataSource(next.dataSource);
          setInventoryLoading(false);
          if (/lead/i.test(appId) && !next.items.some((row) => row.expected_at)) {
            void stampLeadDeadlinesFromMirror(appId, next.items).then((stamped) => {
              if (gen !== inventoryGenRef.current) return;
              setRecordInventory(stamped);
            });
          }
          if (/procurement|p2p/i.test(appId) && !next.items.some((row) => row.expected_at)) {
            void stampP2pDeadlinesFromMirror(appId, next.items).then((stamped) => {
              if (gen !== inventoryGenRef.current) return;
              setRecordInventory(stamped);
            });
          }
        },
      });
      if (gen !== inventoryGenRef.current) return;
      if (inv.ok) {
        inventoryReadyRef.current = true;
        setRecordInventory(inv.items);
        setRecordsColumns(inv.columns);
        setRecordsDataSource(inv.dataSource);
        if (/lead/i.test(appId) && !inv.items.some((row) => row.expected_at)) {
          void stampLeadDeadlinesFromMirror(appId, inv.items).then((stamped) => {
            if (gen !== inventoryGenRef.current) return;
            setRecordInventory(stamped);
          });
        }
        if (/procurement|p2p/i.test(appId) && !inv.items.some((row) => row.expected_at)) {
          void stampP2pDeadlinesFromMirror(appId, inv.items).then((stamped) => {
            if (gen !== inventoryGenRef.current) return;
            setRecordInventory(stamped);
          });
        }
      }
      if (!silent) setInventoryLoading(false);
    },
    [app, appId],
  );

  useEffect(() => {
    travelSignInRetryRef.current = false;
    inventoryReadyRef.current = false;
    inventoryGenRef.current += 1;
    setRecordInventory([]);
    setMisScopedRecords(null);
    setInventoryLoading(true);
    void refresh(false);
    void loadInventory(false);
  }, [appId]); // eslint-disable-line react-hooks/exhaustive-deps -- load dashboard + full inventory once per app

  useEffect(() => {
    if (!refreshNonce) return;
    inventoryGenRef.current += 1;
    // Soft refresh: keep old KPI/MIS on screen; revalidate mirror in background.
    void refresh(true);
    void loadInventory(true, { silent: true });
  }, [refreshNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setKpiFocus(null);
  }, [entity, company, department, userFilter, period, resolvedDates.from, resolvedDates.to]);

  const handleEntityChange = useCallback(
    (next: string) => {
      setEntity(next);
      setCompany('all');
      setDepartment('all');
      setUserFilter('all');
      setRecordsRequester(null);
      setRecordsStatus('all');
      setKpiFocus(null);
    },
    [],
  );

  const handleCompanyChange = useCallback((next: string) => {
    setCompany(next);
    setDepartment('all');
    setUserFilter('all');
    setRecordsRequester(null);
    setRecordsStatus('all');
    setKpiFocus(null);
  }, []);

  const handleDepartmentChange = useCallback((next: string) => {
    setDepartment(next);
    setUserFilter('all');
    setRecordsRequester(null);
    setRecordsStatus('all');
    setKpiFocus(null);
  }, []);

  const clearFilters = useCallback(() => {
    setEntity('all');
    setCompany('all');
    setDepartment('all');
    setUserFilter('all');
    setRecordsRequester(null);
    setPeriod('fy');
    setDateFrom('');
    setDateTo('');
    setRecordsStatus('all');
    setKpiFocus(null);
  }, []);

  const itsmCompanyMode = Boolean(
    data?.report_layout?.kind === 'itsm'
    || /itsm|service_management/i.test(appId || ''),
  );

  const travelMode = Boolean(
    data?.report_layout?.kind === 'travel'
    || /travel|expense_and_travel/i.test(appId || ''),
  );
  const leadMode = Boolean(
    data?.report_layout?.kind === 'lead'
    || /lead/i.test(appId || ''),
  );
  const isPmLayout = data?.report_layout?.kind === 'pm'
    || /project_management|project_tracker/i.test(appId || '');
  const isP2pLayout = data?.report_layout?.kind === 'p2p'
    || /procurement|p2p/i.test(appId || '');
  const isEmsLayout = appKind === 'expense' && !travelMode;
  const hasInventory = !inventoryLoading && recordInventory.length > 0;
  const dropdownFiltersActive = entity !== 'all'
    || company !== 'all'
    || (!itsmCompanyMode && department !== 'all')
    || userFilter !== 'all';
  const periodFiltersKpis = period !== 'all';
  const useClientKpis = hasInventory && (dropdownFiltersActive || periodFiltersKpis);
  const useClientInventory = hasInventory;
  const isSolarLayout = Boolean(
    data?.report_layout?.kind === 'solar'
    || appKind === 'solar'
    || isSolarApplicationId(appId),
  );

  const appRoster = useMemo(() => {
    const fromPayload = mergeDashboardUsers(data?.app_users || []);
    if (fromPayload.length) return fromPayload;
    const fromMgmt = mergeDashboardUsers(fallbackAppUsers);
    if (fromMgmt.length) return fromMgmt;
    // Do not fall back to data.users — that list is ticket activity (often Extrovis-only).
    return [];
  }, [data?.app_users, fallbackAppUsers]);

  const userRoster = useMemo(
    () => mergeDashboardUsers([...(appRoster || []), ...(data?.users || [])]),
    [appRoster, data?.users],
  );

  const stampedInventory = useMemo(
    () => (isEmsLayout
      ? recordInventory
      : stampRecordsWithAssigneeCompany(recordInventory, userRoster, { itsmCompanyMode })),
    [isEmsLayout, itsmCompanyMode, recordInventory, userRoster],
  );

  const tableInventory = useMemo(() => {
    let base = stampedInventory.length ? stampedInventory : recordInventory;
    if (travelMode && travelPackFocus) {
      const section = TRAVEL_PROCESS_SECTIONS.find((row) => row.kind === travelPackFocus.key);
      if (section) {
        base = base.filter((row) => section.match.test(String(row.process_id || row.subject || '')));
      }
    }
    if (isP2pLayout && p2pPackFocus) {
      base = base.filter((row) => p2pRowMatchesPack(row, p2pPackFocus.key));
    }
    return base;
  }, [
    isP2pLayout,
    p2pPackFocus,
    recordInventory,
    stampedInventory,
    travelMode,
    travelPackFocus,
  ]);

  const assignedFilterName = useMemo(() => {
    if (userFilter === 'all') return undefined;
    const hit = userRoster.find((u) => {
      const id = String(u.user_id || '').trim();
      const name = String(u.user_name || '').trim();
      return userFilter === id
        || userFilter === name
        || personDedupeKey(name) === userFilter
        || personDedupeKey(name) === personDedupeKey(userFilter);
    });
    return hit?.user_name || userFilter;
  }, [userFilter, userRoster]);

  const assignedFilterId = useMemo(() => {
    if (userFilter === 'all') return undefined;
    const hit = userRoster.find((u) => {
      const id = String(u.user_id || '').trim();
      const name = String(u.user_name || '').trim();
      return userFilter === id
        || userFilter === name
        || personDedupeKey(name) === userFilter
        || personDedupeKey(name) === personDedupeKey(userFilter);
    });
    return hit?.user_id || (looksLikeKissflowUserId(userFilter) ? userFilter : undefined);
  }, [userFilter, userRoster]);

  const activityDates = period === 'daily';

  const periodScopedInventory = useMemo(() => {
    if (!stampedInventory.length) return [] as AppRecordRow[];
    return filterAppRecords(stampedInventory, {
      dateFrom: resolvedDates.from,
      dateTo: resolvedDates.to,
      itsmCompanyMode,
      travelMode,
      activityDates,
    });
  }, [activityDates, itsmCompanyMode, resolvedDates.from, resolvedDates.to, stampedInventory, travelMode]);

  const filterInventory = useMemo(() => {
    if (!periodScopedInventory.length) return [] as AppRecordRow[];
    return filterAppRecords(periodScopedInventory, {
      entity,
      emsEntityMode: isEmsLayout,
      itsmCompanyMode,
      travelMode,
      leadMode,
    });
  }, [entity, isEmsLayout, itsmCompanyMode, leadMode, periodScopedInventory, travelMode]);

  const companyScopedRecords = useMemo(() => {
    if (!useClientInventory) return [] as AppRecordRow[];
    return filterAppRecords(filterInventory, {
      company,
      emsCompanyMode: isEmsLayout || (travelMode && entity !== 'all'),
      itsmCompanyMode,
      travelMode,
      leadWebsiteMode: leadMode,
    });
  }, [company, entity, filterInventory, isEmsLayout, itsmCompanyMode, leadMode, travelMode, useClientInventory]);

  const scopeRecords = useMemo(() => {
    // IT Help Desk: Department filter removed — always all departments.
    if (itsmCompanyMode || department === 'all') return companyScopedRecords;
    return filterAppRecords(companyScopedRecords, { department });
  }, [companyScopedRecords, department, itsmCompanyMode]);

  const kpiRecords = useMemo(() => {
    if (!useClientInventory) return [] as AppRecordRow[];
    return filterAppRecords(scopeRecords, {
      assigned: assignedFilterName,
      assignedId: assignedFilterId,
      itsmCompanyMode,
    });
  }, [
    assignedFilterId,
    assignedFilterName,
    itsmCompanyMode,
    scopeRecords,
    useClientInventory,
  ]);

  const amountTotals = useMemo(() => {
    const all = kpiRecords;
    const booking = all.filter((r) => /travel_management|travel request|travel booking/i.test(String(r.process_id || r.subject || '')));
    const advance = all.filter((r) => /advance/i.test(String(r.process_id || r.subject || '')));
    const claimed = all.filter((r) => /expense_management|amount claimed|travel expense/i.test(String(r.process_id || r.subject || '')));
    return {
      all: sumRecordAmount(all),
      open: sumRecordAmount(all, 'open'),
      closed: sumRecordAmount(all, 'closed'),
      rejected: sumRecordAmount(all, 'rejected'),
      booking: sumRecordAmount(booking),
      advance: sumRecordAmount(advance),
      claimed: sumRecordAmount(claimed),
    };
  }, [kpiRecords]);

  const ticketKpiRows = itsmCompanyMode && misScopedRecords ? misScopedRecords : kpiRecords;
  const itsmTopSrUsers = useMemo(
    () => (itsmCompanyMode
      ? buildItsmTopIssueUsers(filterItsmByTicketKind(scopeRecords, 'sr'), 10)
      : []),
    [itsmCompanyMode, scopeRecords],
  );
  const itsmTopIncidentUsers = useMemo(
    () => (itsmCompanyMode
      ? buildItsmTopIssueUsers(filterItsmByTicketKind(scopeRecords, 'incident'), 10)
      : []),
    [itsmCompanyMode, scopeRecords],
  );
  const itsmRecurringTable = useMemo(
    () => (itsmCompanyMode
      ? buildItsmRecurringUserTable(scopeRecords, 5, 2)
      : { months: [], rows: [] }),
    [itsmCompanyMode, scopeRecords],
  );
  const itsmRecurringLatestCount = useMemo(() => {
    const latestMonth = [...itsmRecurringTable.months].sort((a, b) => b.key.localeCompare(a.key))[0];
    if (!latestMonth) return 0;
    return itsmRecurringTable.rows.filter((row) => row.monthKey === latestMonth.key).length;
  }, [itsmRecurringTable]);
  const handleSelectTopIssueUser = useCallback((user: ItsmTopIssueUser) => {
    const overallKey = itsmTopUserOverallKey(user.key);
    setKpiFocus(null);
    setRecordsStatus('all');
    setTopIssueDrillMetric(null);
    setRecurringDrillKey(null);
    setRecurringDrillMetric(null);
    setRecurringMonthFocus(null);
    setTopIssueDrillKey((prev) => {
      if (prev === overallKey) {
        setTicketIssueFocus(null);
        setRecordsRequester(null);
        return null;
      }
      setRecordsRequester(user.name);
      setTicketIssueFocus(null);
      return overallKey;
    });
  }, []);
  const handleSelectTopIssueUserOverallMetric = useCallback((
    user: ItsmTopIssueUser,
    metric: ItsmIssueDrillMetric,
  ) => {
    const overallKey = itsmTopUserOverallKey(user.key);
    setRecordsRequester(user.name);
    setTicketIssueFocus(null);
    setRecurringDrillKey(null);
    setRecurringDrillMetric(null);
    setRecurringMonthFocus(null);
    setTopIssueDrillKey(overallKey);
    setTopIssueDrillMetric((prev) => {
      const next = prev === metric ? null : metric;
      if (!next) {
        setKpiFocus(null);
        setRecordsStatus('all');
        return null;
      }
      if (next === 'sla_breached') {
        setKpiFocus('sla_breached');
        setRecordsStatus('all');
      } else {
        setKpiFocus(null);
        setRecordsStatus(next);
      }
      window.requestAnimationFrame(() => {
        misSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return next;
    });
  }, []);
  const handleSelectTopIssueUserIssue = useCallback((name: string, issue: ItsmIssueFace) => {
    const userKey = personDedupeKey(name);
    const drillKey = `${userKey}::${issue.key}`;
    setKpiFocus(null);
    setRecordsStatus('all');
    setTopIssueDrillMetric(null);
    setRecurringDrillKey(null);
    setRecurringDrillMetric(null);
    setRecurringMonthFocus(null);
    setTopIssueDrillKey((prev) => {
      if (prev === drillKey) {
        setTicketIssueFocus(null);
        setRecordsRequester(null);
        return null;
      }
      setRecordsRequester(name);
      setTicketIssueFocus({ key: issue.key, label: issue.label });
      return drillKey;
    });
  }, []);
  const handleSelectTopIssueUserMetric = useCallback((
    name: string,
    issue: ItsmIssueFace,
    metric: ItsmIssueDrillMetric,
  ) => {
    const userKey = personDedupeKey(name);
    const drillKey = `${userKey}::${issue.key}`;
    setRecordsRequester(name);
    setTicketIssueFocus({ key: issue.key, label: issue.label });
    setRecurringDrillKey(null);
    setRecurringDrillMetric(null);
    setRecurringMonthFocus(null);
    setTopIssueDrillKey(drillKey);
    setTopIssueDrillMetric((prev) => {
      const next = prev === metric ? null : metric;
      if (!next) {
        setKpiFocus(null);
        setRecordsStatus('all');
        return null;
      }
      if (next === 'sla_breached') {
        setKpiFocus('sla_breached');
        setRecordsStatus('all');
      } else {
        setKpiFocus(null);
        setRecordsStatus(next);
      }
      window.requestAnimationFrame(() => {
        misSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return next;
    });
  }, []);
  const handleSelectRecurringMonth = useCallback((month: ItsmRecurringMonth) => {
    const drillKey = itsmRecurringMonthDrillKey(month.key);
    setKpiFocus(null);
    setRecordsStatus('all');
    setTopIssueDrillKey(null);
    setTopIssueDrillMetric(null);
    setRecurringDrillMetric(null);
    setTicketIssueFocus(null);
    setRecordsRequester(null);
    setRecurringDrillKey((prev) => {
      if (prev === drillKey) {
        setRecurringMonthFocus(null);
        return null;
      }
      setRecurringMonthFocus(month);
      window.requestAnimationFrame(() => {
        misSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return drillKey;
    });
  }, []);
  const handleSelectRecurringMonthMetric = useCallback((
    month: ItsmRecurringMonth,
    metric: ItsmIssueDrillMetric,
  ) => {
    const drillKey = itsmRecurringMonthDrillKey(month.key);
    setTopIssueDrillKey(null);
    setTopIssueDrillMetric(null);
    setRecordsRequester(null);
    setTicketIssueFocus(null);
    setRecurringMonthFocus(month);
    setRecurringDrillKey(drillKey);
    setRecurringDrillMetric((prev) => {
      const next = prev === metric ? null : metric;
      if (!next) {
        setKpiFocus(null);
        setRecordsStatus('all');
        return null;
      }
      if (next === 'sla_breached') {
        setKpiFocus('sla_breached');
        setRecordsStatus('all');
      } else {
        setKpiFocus(null);
        setRecordsStatus(next);
      }
      window.requestAnimationFrame(() => {
        misSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return next;
    });
  }, []);
  const handleSelectRecurringRow = useCallback((row: ItsmRecurringTableRow) => {
    const month: ItsmRecurringMonth = {
      key: row.monthKey,
      label: row.monthLabel,
      from: row.from,
      to: row.to,
      issues: [row.issue],
    };
    setKpiFocus(null);
    setRecordsStatus('all');
    setTopIssueDrillKey(null);
    setTopIssueDrillMetric(null);
    setRecurringDrillMetric(null);
    setRecurringDrillKey((prev) => {
      if (prev === row.key) {
        setTicketIssueFocus(null);
        setRecordsRequester(null);
        setRecurringMonthFocus(null);
        return null;
      }
      setRecordsRequester(row.userName);
      setTicketIssueFocus({ key: row.issue.key, label: row.issue.label });
      setRecurringMonthFocus(month);
      return row.key;
    });
  }, []);
  const handleSelectRecurringRowMetric = useCallback((
    row: ItsmRecurringTableRow,
    metric: ItsmIssueDrillMetric,
  ) => {
    const month: ItsmRecurringMonth = {
      key: row.monthKey,
      label: row.monthLabel,
      from: row.from,
      to: row.to,
      issues: [row.issue],
    };
    setTopIssueDrillKey(null);
    setTopIssueDrillMetric(null);
    setRecordsRequester(row.userName);
    setTicketIssueFocus({ key: row.issue.key, label: row.issue.label });
    setRecurringMonthFocus(month);
    setRecurringDrillKey(row.key);
    setRecurringDrillMetric((prev) => {
      const next = prev === metric ? null : metric;
      if (!next) {
        setKpiFocus(null);
        setRecordsStatus('all');
        return null;
      }
      if (next === 'sla_breached') {
        setKpiFocus('sla_breached');
        setRecordsStatus('all');
      } else {
        setKpiFocus(null);
        setRecordsStatus(next);
      }
      window.requestAnimationFrame(() => {
        misSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return next;
    });
  }, []);
  const handleColumnScopedRows = useCallback((payload: { kpiRows: AppRecordRow[]; sourceRows: AppRecordRow[] }) => {
    setMisScopedRecords(payload.kpiRows);
  }, []);

  useEffect(() => {
    setMisScopedRecords(null);
    setTravelPackFocus(null);
    setSolarPackFocus(null);
    setPmPackFocus(null);
    setP2pPackFocus(null);
    setAdoptionFocus('all');
    setAdoptionOpen(false);
    setUsageReportOpen(false);
  }, [entity, company, department, userFilter, period, dateFrom, dateTo]);

  useEffect(() => {
    setTopIssueUsersFocus(null);
    setTopIssueDrillKey(null);
    setTopIssueDrillMetric(null);
    setRecurringIssuesOpen(false);
    setRecurringDrillKey(null);
    setRecurringDrillMetric(null);
    setRecurringMonthFocus(null);
    setTicketIssueFocus(null);
    setRecordsRequester(null);
  }, [entity, company, department, period, dateFrom, dateTo]);

  const todayKind = kpiFocus === 'opened_today' ? 'opened' : kpiFocus === 'closed_today' ? 'closed' : undefined;

  const scopedRecords = useMemo(() => {
    if (!useClientInventory) return [] as AppRecordRow[];
    const byStatus = (recordsStatus === 'all' && !todayKind)
      ? kpiRecords
      : filterAppRecords(kpiRecords, {
        status: recordsStatus,
        todayKind,
      });
    return byStatus;
  }, [kpiRecords, recordsStatus, todayKind, useClientInventory]);

  const misOwnerMode = isP2pLayout ? 'assignee_or_requester' as const : 'assignee' as const;

  const identityAssignees = useMemo(() => {
    if (!itsmCompanyMode || !stampedInventory.length) return [] as AppDashboardUser[];
    return buildMisUsersFromRecords(stampedInventory, userRoster, { ownerMode: misOwnerMode });
  }, [itsmCompanyMode, misOwnerMode, stampedInventory, userRoster]);

  const identityRoster = useMemo(
    () => (itsmCompanyMode ? unionRosterWithTicketUsers(appRoster, identityAssignees) : appRoster),
    [appRoster, identityAssignees, itsmCompanyMode],
  );

  const clientMisUsers = useMemo(() => {
    const ticketUsers = useClientInventory
      ? buildMisUsersFromRecords(scopedRecords, userRoster, { ownerMode: misOwnerMode })
      : mergeRosterWithTicketCounts(identityRoster, data?.users || []);
    return sortByClosedDesc(misEligibleUsers(ticketUsers, userRoster));
  }, [
    data?.users,
    identityRoster,
    misOwnerMode,
    scopedRecords,
    useClientInventory,
    userRoster,
  ]);

  const workUsers = useMemo(() => {
    // Enrich APP_ROLE roster with legal company + email from application tickets
    // (requester user_details_lookup / assignee), then overlay Kissflow sign-in.
    const enriched = stampAppUsersWithCompanyFromRecords(
      overlayRosterSignIn(identityRoster, userRoster),
      stampedInventory.length ? stampedInventory : recordInventory,
    );
    const companyActive = company !== 'all';
    const entityActive = entity !== 'all';
    if (!companyActive && !entityActive) return enriched;

    // Company filter: exact legal company only (IT agents on Holding tickets
    // must not appear under Holding — e.g. Mugesh).
    if (companyActive) {
      return enriched.filter((u) => userMatchesCompanyFilter(u, company));
    }

    // Entity-only: prefer ticket assignees in that entity (roster rarely has entity).
    const scopedTicketUsers = useClientInventory && scopeRecords.length
      ? buildMisUsersFromRecords(scopeRecords, userRoster, { ownerMode: misOwnerMode })
      : [];
    return overlayRosterSignIn(
      scopedTicketUsers.length ? scopedTicketUsers : enriched,
      userRoster,
    );
  }, [
    company,
    entity,
    identityRoster,
    itsmCompanyMode,
    misOwnerMode,
    recordInventory,
    scopeRecords,
    stampedInventory,
    useClientInventory,
    userRoster,
  ]);

  /** MIS-eligible users (assignees with tickets + login) in Entity/Company/Period scope. */
  const misScopeUsers = useMemo(() => {
    const ticketUsers = useClientInventory
      ? buildMisUsersFromRecords(scopeRecords, userRoster, { ownerMode: misOwnerMode })
      : mergeRosterWithTicketCounts(identityRoster, data?.users || []);
    return misEligibleUsers(ticketUsers, userRoster);
  }, [
    data?.users,
    identityRoster,
    misOwnerMode,
    scopeRecords,
    useClientInventory,
    userRoster,
  ]);

  /** Adoption roster: usable names, deduped. Expense Management Users card uses this count. */
  const adoptionFilterUsers = useMemo(() => uniqueUsersForFilter(workUsers), [workUsers]);

  /** Role dropdowns: one row per role user, separate from the adoption Users card. */
  const roleFilterUsers = useMemo(() => {
    const roleDashboard = isEmsLayout || leadMode || isPmLayout || itsmCompanyMode || travelMode || isSolarLayout || isP2pLayout;
    if (!roleDashboard) return [] as AppDashboardUser[];
    const namedRoster = isPmLayout ? (data?.app_users || []) : [];
    // Expense and Solar: only the application's database users (APP_ROLE). Claim requesters are not application users.
    // Travel, Lead, IT Help Desk, and Procurement to Pay: application users only. Record requesters are not the application total.
    const databaseUsers = (data?.app_users?.length ? data.app_users : fallbackAppUsers);
    const fullRoster = travelMode || leadMode || itsmCompanyMode || isP2pLayout;
    const source = (isEmsLayout || isSolarLayout)
      ? databaseUsers
      : fullRoster
      ? [
        ...(data?.app_users || []),
        ...fallbackAppUsers,
        ...(data?.users || []),
      ]
      : (fallbackAppUsers.length > namedRoster.length
        ? fallbackAppUsers
        : (namedRoster.length ? namedRoster : fallbackAppUsers));
    const roster = emsRoleUsers(source);
    if (!roster.length) return [] as AppDashboardUser[];
    if (leadMode) {
      const roleSource = (data?.app_users?.length || fallbackAppUsers.length)
        ? [...(data?.app_users || []), ...fallbackAppUsers]
        : roster;
      const adopted = uniqueUsersForFilter(emsRoleUsers(roleSource))
        .filter((user) => Boolean(user.ever_logged_in || user.last_sign_in));
      if (entity === 'all' && company === 'all') return adopted;
      return leadUsersOnRecords(adopted, companyScopedRecords);
    }
    if (company === 'all' && entity === 'all') return roster;
    const stamped = stampAppUsersWithCompanyFromRecords(
      roster,
      stampedInventory.length ? stampedInventory : recordInventory,
    );
    if (travelMode && entity !== 'all') {
      const claimCompanies = emsCompanyOptionsFromRecords(filterInventory)
        .filter((row) => travelCompanyMatchesEntity(row.label, entity))
        .map((row) => row.id);
      const catalogIds = travelEntityCompanyCatalog(entity).map((row) => row.label.toLowerCase());
      const companyIds = [...new Set([...claimCompanies, ...catalogIds])];
      return stamped.filter((user) => (
        userMatchesClaimCompanies(user, companyIds, company)
        || ((entity === 'extrovis' || entity === 'venwind') && String(company || 'all') === 'all' && travelUserInCompanyScope(user, entity, company))
      ));
    }
    if ((travelMode || isSolarLayout || itsmCompanyMode || isP2pLayout || isPmLayout || isEmsLayout) && (entity !== 'all' || company !== 'all')) {
      if ((isP2pLayout || isPmLayout || isEmsLayout) && company !== 'all') {
        return stamped.filter((user) => userMatchesEmsCompanyKey(user, company));
      }
      return stamped.filter((user) => travelUserInCompanyScope(user, entity, company));
    }
    if (company !== 'all' && !leadMode) return stamped.filter((u) => userMatchesCompanyFilter(u, company));
    return stamped;
  }, [company, companyScopedRecords, data?.app_users, data?.users, entity, fallbackAppUsers, filterInventory, isEmsLayout, isPmLayout, isP2pLayout, isSolarLayout, itsmCompanyMode, leadMode, recordInventory, stampedInventory, travelMode]);

  const userFilterPeople = useMemo(() => {
    if ((isEmsLayout || leadMode || isPmLayout || itsmCompanyMode || travelMode || isSolarLayout || isP2pLayout) && roleFilterUsers.length) return roleFilterUsers;
    // Lead / ITSM / P2P / PM / Solar / Travel: User filter = adoption / APP_ROLE roster.
    if (
      leadMode
      || itsmCompanyMode
      || appKind === 'itsm'
      || isEmsLayout
      || isP2pLayout
      || isPmLayout
      || isSolarLayout
      || travelMode
    ) {
      return adoptionFilterUsers;
    }
    // Other apps: User filter = MIS-eligible users
    // (assignees with tickets + login in Entity/Company/Period scope).
    return misScopeUsers;
  }, [
    adoptionFilterUsers,
    appKind,
    roleFilterUsers,
    isEmsLayout,
    isP2pLayout,
    isPmLayout,
    isSolarLayout,
    itsmCompanyMode,
    leadMode,
    misScopeUsers,
    travelMode,
  ]);

  const travelRoleFilterUsers = useMemo(() => {
    if (!travelMode || company !== 'all' || entity !== 'all') return [] as AppDashboardUser[];
    return emsRoleUsers(data?.app_users || []);
  }, [company, data?.app_users, entity, travelMode]);

  const listedFilterUsers = useMemo(() => {
    const roleDashboard = isEmsLayout || leadMode || isPmLayout || itsmCompanyMode || travelMode || isSolarLayout || isP2pLayout;
    if (!roleDashboard) return uniqueUsersForFilter(userFilterPeople);
    const travelUnscopedRole = travelMode && company === 'all' && entity === 'all' && travelRoleFilterUsers.length > 0;
    const rows = emsRoleUsers(travelUnscopedRole ? travelRoleFilterUsers : userFilterPeople);
    // Lead stores the same person on the role roster and on lead activity, often under two Kissflow ids.
    if (leadMode) return uniqueUsersForFilter(rows);
    return rows;
  }, [company, entity, isEmsLayout, isPmLayout, isP2pLayout, isSolarLayout, itsmCompanyMode, leadMode, travelMode, travelRoleFilterUsers, userFilterPeople]);

  const usageReportPeople = useMemo(() => {
    if (userFilter === 'all') return listedFilterUsers;
    return listedFilterUsers.filter((user) => userMatchesFilter(user, userFilter));
  }, [listedFilterUsers, userFilter]);

  const adoptionUsersCount = useMemo(() => {
    const unscoped = company === 'all' && entity === 'all';
    if (unscoped) {
      const overview = Number(rosterAppTotals?.total || 0);
      if (overview > 0) return overview;
      const payload = Number(data?.metrics.total_users || 0);
      if (payload > 0) return payload;
    }
    return listedFilterUsers.length;
  }, [company, data?.metrics.total_users, entity, listedFilterUsers.length, rosterAppTotals?.total]);

  const userFilterOptions = useMemo(() => {
    const unique = listedFilterUsers
      .map((u) => ({
        id: String(u.user_id || '').trim() || personDedupeKey(u.user_name) || String(u.user_name),
        label: String(u.user_name || u.user_id),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
    const filterCount = (isEmsLayout || isSolarLayout || leadMode) ? listedFilterUsers.length : adoptionUsersCount;
    const base = [
      { id: 'all', label: filterCount ? `All Users (${filterCount})` : 'All Users' },
      ...unique,
    ];
    const selectedStillValid = unique.some((o) => filterOptionMatches(o, userFilter));
    return selectedStillValid
      ? ensureFilterOption(base, userFilter, assignedFilterName)
      : base;
  }, [adoptionUsersCount, assignedFilterName, isEmsLayout, isSolarLayout, leadMode, listedFilterUsers, userFilter]);

  useEffect(() => {
    if (userFilter === 'all') return;
    const valid = userFilterOptions.some((o) => filterOptionMatches(o, userFilter));
    if (!valid) setUserFilter('all');
  }, [userFilter, userFilterOptions]);

  const displayedMisUsers = useMemo(() => {
    let rows = clientMisUsers;
    if (userFilter !== 'all') rows = rows.filter((u) => userMatchesFilter(u, userFilter));
    return rows;
  }, [clientMisUsers, userFilter]);

  const USER_PAGE_SIZE = 40;
  useEffect(() => {
    setUserPage(0);
  }, [entity, company, department, userFilter, period]);
  const pagedMisUsers = displayedMisUsers.slice(0, (userPage + 1) * USER_PAGE_SIZE);
  const hasMoreMisUsers = displayedMisUsers.length > pagedMisUsers.length;

  const entityOptions = useMemo(() => {
    // Same Entity filter on every dashboard, including Expense: Refex / Extrovis / Venwind.
    // Keep buckets at count 0 so the select cannot snap back to All.
    const source = periodScopedInventory.length ? periodScopedInventory : recordInventory;
    const rows = isEmsLayout
      ? (['refex', 'extrovis', 'venwind'] as const).map((id) => ({
        id,
        label: id === 'refex' ? 'Refex' : id === 'extrovis' ? 'Extrovis' : 'Venwind',
        count: source.filter((row) => expenseClaimEntity(row) === id).length,
      }))
      : leadMode
        ? leadEntityCounts(source)
        : entityCountsFromRecords(source, { itsmCompanyMode });
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.id] = r.count;
    return ensureFilterOption(
      buildEntityBucketOptions(counts, { mode: 'all_buckets', allLabel: 'All entities' }),
      entity,
    );
  }, [entity, isEmsLayout, itsmCompanyMode, leadMode, periodScopedInventory, recordInventory]);

  const companyOptions = useMemo(() => {
    if (leadMode) {
      const source = periodScopedInventory.length ? periodScopedInventory : recordInventory;
      const options = mergeLeadWebsiteFilterOptions(websiteCountsFromRecords(source))
        .filter((row) => row.id === 'all' || leadWebsiteMatchesEntity(String(row.label || row.id), entity));
      return ensureFilterOption(options, company);
    }
    if (travelMode && entity !== 'all') {
      const fromClaims = emsCompanyOptionsFromRecords(filterInventory)
        .filter((row) => travelCompanyMatchesEntity(row.label, entity));
      const seen = new Set(fromClaims.map((row) => normalizeCompanyText(row.label)));
      const catalog = travelEntityCompanyCatalog(entity)
        .filter((row) => !seen.has(normalizeCompanyText(row.label)))
        .map((row) => ({ id: row.label.toLowerCase(), label: row.label }));
      return sortCompanyFilterOptions(ensureFilterOption(
        [{ id: 'all', label: 'All companies' }, ...fromClaims, ...catalog],
        company,
      ));
    }
    if (isEmsLayout) {
      const entityBucket = entity === 'refex' || entity === 'extrovis' || entity === 'venwind' ? entity : 'all';
      const source = entityBucket === 'all'
        ? (filterInventory.length ? filterInventory : recordInventory)
        : filterInventory;
      const fromClaims = emsCompanyOptionsFromRecords(source, { useCompanyKey: true })
        .filter((row) => entityBucket === 'all' || travelCompanyMatchesEntity(row.label, entityBucket));
      if (entityBucket === 'all') {
        return sortCompanyFilterOptions(ensureFilterOption(
          [{ id: 'all', label: 'All companies' }, ...fromClaims],
          company,
        ));
      }
      const catalog = itsmCompaniesForEntity(entityBucket);
      const seen = new Set(catalog.map((row) => normalizeCompanyText(row.label)));
      const extras = fromClaims.filter((row) => {
        const key = normalizeCompanyText(row.label);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return companyBelongsToEntity(row.label, entityBucket);
      });
      return sortCompanyFilterOptions(ensureFilterOption(
        [
          { id: 'all', label: 'All companies' },
          ...catalog.map((row) => ({ id: row.id, label: row.label })),
          ...extras,
        ],
        company,
      ));
    }
    if ((itsmCompanyMode || isP2pLayout || isPmLayout) && (entity === 'refex' || entity === 'extrovis' || entity === 'venwind')) {
      const source = filterInventory.length ? filterInventory : stampedInventory;
      const rows = companyCountsFromRecords(source, { itsmCompanyMode, entity });
      const counts: Record<string, number> = {};
      for (const row of rows) counts[row.id] = row.count;
      const catalog = itsmCompaniesForEntity(entity);
      const seen = new Set(catalog.map((row) => normalizeCompanyText(row.label)));
      const extras: Array<{ id: string; label: string }> = [];
      const pushExtra = (id: string, label: string) => {
        const key = normalizeCompanyText(label);
        if (!key || seen.has(key) || !companyBelongsToEntity(label, entity)) return;
        seen.add(key);
        extras.push({ id, label });
      };
      for (const row of rows) {
        if (row.id === 'all') continue;
        pushExtra(row.id, row.label);
      }
      if (isP2pLayout || isPmLayout) {
        for (const row of source) {
          const label = String(row.company_name || row.company || row.entity || '').trim();
          if (!label || label === '—' || label === '-' || isEntityBucketLabel(label)) continue;
          pushExtra(resolveCompanyIdFromText(label) || companyIdFromLabel(label), label);
        }
      }
      return sortCompanyFilterOptions(ensureFilterOption(
        [
          { id: 'all', label: 'All companies' },
          ...catalog.map((row) => ({
            id: row.id,
            label: row.label,
            count: Number(counts[row.id] || 0),
          })),
          ...extras,
        ],
        company,
      ));
    }
    // Same Company filter on every other dashboard: Refex catalog scoped by Entity.
    const source = filterInventory.length ? filterInventory : stampedInventory;
    const companyEntity = entity === 'refex' || entity === 'extrovis' || entity === 'venwind'
      ? entity
      : 'all';
    const rows = companyCountsFromRecords(source, { itsmCompanyMode, entity: companyEntity });
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.id] = r.count;
    let options = buildRefexCompanyOptions(counts, {
      includeAll: true,
      allLabel: 'All companies',
      entity: companyEntity,
    });
    if ((travelMode || isSolarLayout) && (companyEntity === 'refex' || companyEntity === 'venwind')) {
      const allowed = new Set(companiesForEntityBucket(companyEntity).map((row) => row.id));
      options = options.filter((row) => row.id === 'all' || allowed.has(row.id));
    }
    return sortCompanyFilterOptions(ensureFilterOption(options, company));
  }, [company, entity, filterInventory, isEmsLayout, isPmLayout, isP2pLayout, isSolarLayout, itsmCompanyMode, leadMode, periodScopedInventory, recordInventory, stampedInventory, travelMode]);

  const departmentOptions = useMemo(() => {
    // IT Help Desk: no Department filter.
    if (itsmCompanyMode || (!isEmsLayout && !travelMode && !isPmLayout)) {
      return [] as Array<{ id: string; label: string }>;
    }
    // Travel: distinct Department values from ticket records.
    if (travelMode) {
      const allSource = entity === 'all'
        ? (stampedInventory.length ? stampedInventory : recordInventory)
        : filterInventory;
      const rows = departmentCountsFromRecords(allSource);
      return ensureFilterOption(
        [{ id: 'all', label: 'All departments' }, ...rows.map((r) => ({ id: r.id, label: r.label, count: r.count }))],
        department,
      );
    }
    const rows = departmentCountsFromRecords(companyScopedRecords);
    if (!rows.length) return [] as Array<{ id: string; label: string }>;
    return ensureFilterOption(
      [{ id: 'all', label: 'All departments' }, ...rows.map((r) => ({ id: r.id, label: r.label }))],
      department,
    );
  }, [
    companyScopedRecords,
    department,
    isEmsLayout,
    isPmLayout,
    itsmCompanyMode,
    entity,
    filterInventory,
    recordInventory,
    stampedInventory,
    travelMode,
  ]);

  const openVal = Number(data?.metrics.open ?? data?.metrics.pending ?? 0);
  const closedVal = Number(data?.metrics.closed ?? data?.metrics.completed ?? 0);
  const rejectedVal = Number(data?.metrics.rejected || 0);

  const clientKpis = useMemo(() => {
    if (useClientKpis) return summarizeAppRecords(ticketKpiRows);
    if (userFilter !== 'all' && displayedMisUsers.length) return sumUserKpis(displayedMisUsers);
    return { total: Number(data?.metrics.total ?? 0), open: openVal, closed: closedVal, rejected: rejectedVal };
  }, [closedVal, data?.metrics.total, displayedMisUsers, openVal, rejectedVal, ticketKpiRows, useClientKpis, userFilter]);

  const kpiTotal = clientKpis.total;
  const kpiOpen = clientKpis.open;
  const kpiClosed = clientKpis.closed;
  const kpiRejected = clientKpis.rejected;

  /** Same Entity + Company filters on every dashboard. */
  const showCompanyFilter = true;

  const selectedUserAdoption = useMemo(() => {
    if (userFilter === 'all') return null;
    const merged = new Map<string, AppDashboardUser>();
    for (const user of [...workUsers, ...listedFilterUsers]) {
      if (!userMatchesFilter(user, userFilter)) continue;
      const key = personDedupeKey(user.user_name) || String(user.user_id || '').trim().toLowerCase();
      if (!key) continue;
      const hit = merged.get(key);
      if (!hit) {
        merged.set(key, { ...user });
        continue;
      }
      if (user.last_sign_in && (!hit.last_sign_in || new Date(String(user.last_sign_in)) > new Date(String(hit.last_sign_in)))) {
        hit.last_sign_in = user.last_sign_in;
      }
      if (user.ever_logged_in) hit.ever_logged_in = true;
    }
    return adoptionCounts([...merged.values()]);
  }, [listedFilterUsers, userFilter, workUsers]);

  const travelEntityAdoption = useMemo(() => {
    if (!travelMode || (entity === 'all' && company === 'all') || userFilter !== 'all') return null;
    return adoptionCounts(listedFilterUsers);
  }, [company, entity, listedFilterUsers, travelMode, userFilter]);

  const leadScopeAdoption = useMemo(() => {
    if (!leadMode || userFilter !== 'all' || (entity === 'all' && company === 'all')) return null;
    return adoptionCounts(listedFilterUsers);
  }, [company, entity, leadMode, listedFilterUsers, userFilter]);

  const scopedIdle = dropdownFiltersActive && useClientKpis && kpiTotal === 0;
  const companyScopedAdoption = company !== 'all'
    || (!itsmCompanyMode && department !== 'all')
    || entity !== 'all';
  const workAdoption = useMemo(() => adoptionCounts(workUsers), [workUsers]);
  const payloadAdoption = Number(data?.metrics.sign_in_rate_overall ?? data?.metrics.user_adoption_pct ?? 0);
  const adoptionPct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
  const adoptionOverall = selectedUserAdoption
    ? adoptionPct(selectedUserAdoption.ever, selectedUserAdoption.all)
    : travelEntityAdoption
    ? adoptionPct(travelEntityAdoption.ever, travelEntityAdoption.all)
    : leadScopeAdoption
    ? adoptionPct(leadScopeAdoption.ever, leadScopeAdoption.all)
    : scopedIdle
    ? 0
    : companyScopedAdoption
      ? adoptionPct(workAdoption.ever, workAdoption.all)
      : ((isEmsLayout || travelMode || leadMode || itsmCompanyMode || isSolarLayout || isP2pLayout || isPmLayout) && !payloadAdoption && rosterAppTotals)
        ? rosterAppTotals.rate
        : payloadAdoption;
  const adoptionToday = selectedUserAdoption
    ? adoptionPct(selectedUserAdoption.today, selectedUserAdoption.all)
    : travelEntityAdoption
    ? adoptionPct(travelEntityAdoption.today, travelEntityAdoption.all)
    : leadScopeAdoption
    ? adoptionPct(leadScopeAdoption.today, leadScopeAdoption.all)
    : scopedIdle
    ? 0
    : companyScopedAdoption
      ? adoptionPct(workAdoption.today, workAdoption.all)
      : Number(data?.metrics.sign_in_rate_today || 0);
  const signedInToday = selectedUserAdoption
    ? selectedUserAdoption.today
    : travelEntityAdoption
    ? travelEntityAdoption.today
    : leadScopeAdoption
    ? leadScopeAdoption.today
    : scopedIdle
    ? 0
    : companyScopedAdoption
      ? workAdoption.today
      : ((isEmsLayout || travelMode || leadMode || itsmCompanyMode || isSolarLayout || isP2pLayout || isPmLayout) && !Number(data?.metrics.signed_in_today) && rosterAppTotals)
        ? rosterAppTotals.today
        : Number(data?.metrics.signed_in_today || 0);

  const p2pDocRows = useMemo((): P2pDocRow[] => {
    if (!isP2pLayout) return [];
    if (useClientKpis && kpiRecords.length) {
      const buckets: Record<'PO' | 'PR', P2pDocRow> = {
        PO: { key: 'purchase_orders', title: 'Purchase Order', short: 'PO', total: 0, open: 0, closed: 0, rejected: 0 },
        PR: { key: 'purchase_requests', title: 'Purchase Requisition', short: 'PR', total: 0, open: 0, closed: 0, rejected: 0 },
      };
      for (const r of kpiRecords) {
        const short = p2pDocShort({ key: String(r.process_id || ''), title: String(r.subject || '') });
        const b = buckets[short];
        b.total += 1;
        const s = String(r.status || '').toLowerCase();
        if (s === 'closed') b.closed += 1;
        else if (s === 'rejected') b.rejected += 1;
        else b.open += 1;
      }
      return [buckets.PO];
    }
    const rows = (data?.by_process || []).map((row) => {
      const key = String(row.process_id || row.process_name || row.process_label);
      const title = String(row.process_label || row.process_name || row.process_id);
      return {
        key,
        title,
        short: p2pDocShort({ key, title }),
        total: displayDashCount(row.total),
        open: displayDashCount(row.open_count ?? row.pending),
        closed: displayDashCount(row.closed ?? row.completed),
        rejected: displayDashCount(row.rejected),
      };
    });
    if (!rows.length) {
      return [
        { key: 'purchase_orders', title: 'Purchase Order', short: 'PO' as const, total: 0, open: 0, closed: 0, rejected: 0 },
      ];
    }
    return rows.filter((row) => row.short === 'PO');
  }, [data?.by_process, isP2pLayout, kpiRecords, useClientKpis]);

  const handleKpiClick = useCallback((focus: RecordKpiFocus) => {
    setTravelPackFocus(null);
    setSolarPackFocus(null);
    setPmPackFocus(null);
    setP2pPackFocus(null);
    setAdoptionOpen(false);
    setUsageReportOpen(false);
    setTopIssueUsersFocus(null);
    setTicketIssueFocus(null);
    setRecordsRequester(null);
    setTopIssueDrillKey(null);
    setTopIssueDrillMetric(null);
    setKpiFocus((prev) => {
      const next = prev === focus ? null : focus;
      if (
        isSolarLayout
        || !next
        || next === 'total'
        || next === 'opened_today'
        || next === 'closed_today'
        || next === 'sla_breached'
      ) {
        setRecordsStatus('all');
      } else {
        setRecordsStatus(next);
      }
      return next;
    });
    window.requestAnimationFrame(() => {
      misSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [isSolarLayout]);

  const handleP2pPackClick = useCallback((key: P2pPackKind, metric: P2pPackMetric) => {
    setKpiFocus(null);
    setTravelPackFocus(null);
    setSolarPackFocus(null);
    setPmPackFocus(null);
    setAdoptionOpen(false);
    setUsageReportOpen(false);
    setTopIssueUsersFocus(null);
    setTicketIssueFocus(null);
    setP2pPackFocus((prev) => {
      if (prev?.key === key && prev?.metric === metric) {
        setRecordsStatus('all');
        return null;
      }
      setRecordsStatus(metric === 'total' ? 'all' : metric);
      return { key, metric };
    });
    scrollToAppRecords();
  }, []);

  const handleTravelPackClick = useCallback((key: TravelPackKind, metric: TravelPackMetric) => {
    setKpiFocus(null);
    setSolarPackFocus(null);
    setPmPackFocus(null);
    setP2pPackFocus(null);
    setAdoptionOpen(false);
    setTopIssueUsersFocus(null);
    setTicketIssueFocus(null);
    setRecordsRequester(null);
    setTravelPackFocus((prev) => {
      if (prev?.key === key && prev?.metric === metric) {
        setRecordsStatus('all');
        return null;
      }
      setRecordsStatus(metric === 'open' ? 'open' : metric === 'closed' ? 'closed' : 'all');
      return { key, metric };
    });
    window.requestAnimationFrame(() => {
      misSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const handleSolarPackClick = useCallback((key: SolarPackKind, metric: SolarPackMetric) => {
    setKpiFocus(null);
    setTravelPackFocus(null);
    setPmPackFocus(null);
    setP2pPackFocus(null);
    setAdoptionOpen(false);
    setUsageReportOpen(false);
    setTopIssueUsersFocus(null);
    setTicketIssueFocus(null);
    setSolarPackFocus((prev) => {
      if (prev?.key === key && prev?.metric === metric) {
        setRecordsStatus('all');
        return null;
      }
      setRecordsStatus('all');
      return { key, metric };
    });
    window.requestAnimationFrame(() => {
      misSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const pmDashPage = useMemo(
    () => (isPmLayout ? readPmDashPage(searchParams) : null),
    [isPmLayout, searchParams],
  );

  const openPmDashPage = useCallback((pm: string, metric?: string) => {
    setSearchParams(withEmbedParams(searchParams, {
      tab: 'dashboard',
      pm,
      metric: metric ?? null,
    }));
  }, [searchParams, setSearchParams]);

  const closePmDashPage = useCallback(() => {
    setSearchParams(withEmbedParams(searchParams, { tab: 'dashboard', pm: null, metric: null }));
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (!isPmLayout) return undefined;
    const page = readPmDashPage(searchParams);
    if (!page) {
      setPmPackFocus(null);
      setUsageReportOpen(false);
      setAdoptionOpen(false);
      setKpiFocus((prev) => (prev === 'opened_today' || prev === 'closed_today' ? null : prev));
      return undefined;
    }
    setTravelPackFocus(null);
    setSolarPackFocus(null);
    setP2pPackFocus(null);
    setTopIssueUsersFocus(null);
    setTicketIssueFocus(null);
    if (page.kind === 'pack') {
      setKpiFocus(null);
      setUsageReportOpen(false);
      setAdoptionOpen(false);
      setRecordsStatus('all');
      setPmPackFocus((prev) => (
        prev?.key === page.key && prev.metric === page.metric ? prev : { key: page.key, metric: page.metric }
      ));
    } else if (page.kind === 'today') {
      setPmPackFocus(null);
      setUsageReportOpen(false);
      setAdoptionOpen(false);
      setRecordsStatus('all');
      setKpiFocus(page.metric === 'opened' ? 'opened_today' : 'closed_today');
    } else if (page.kind === 'users') {
      setPmPackFocus(null);
      setKpiFocus(null);
      setAdoptionOpen(false);
      setRecordsStatus('all');
      setUsageReportOpen(true);
    } else {
      setPmPackFocus(null);
      setKpiFocus(null);
      setUsageReportOpen(false);
      setAdoptionFocus(page.kind === 'adoption' ? page.focus : 'today');
      setAdoptionOpen(true);
      setLeadAdoptionList('roster');
    }
    const target = page.kind === 'users'
      ? TRAVEL_USAGE_REPORT_ID
      : page.kind === 'adoption' || page.kind === 'signed'
        ? ADOPTION_REPORT_ID
        : APP_RECORDS_SECTION_ID;
    const timer = window.setTimeout(() => {
      document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isPmLayout, searchParams]);

  const handlePmPackClick = useCallback((key: PmPackKind, metric: PmPackMetric) => {
    openPmDashPage(key, metric);
  }, [openPmDashPage]);

  const handleAdoptionClick = useCallback((focus: AdoptionFocus) => {
    setKpiFocus(null);
    setTravelPackFocus(null);
    setSolarPackFocus(null);
    setPmPackFocus(null);
    setP2pPackFocus(null);
    setTopIssueUsersFocus(null);
    setTicketIssueFocus(null);
    setRecordsStatus('all');
    setUsageReportOpen(false);
    setUsersOpen(false);
    // Lead / ITSM / EMS / P2P / Solar / PM / Travel Users card → APP_ROLE adoption roster list.
    // Adoption · overall / Signed in today → full APP_ROLE roster.
    const itsmMode = itsmCompanyMode || appKind === 'itsm';
    setLeadAdoptionList('roster');
    // Lead + ITSM + EMS + P2P + Solar + PM + Travel stay on the dashboard adoption report
    // so the Users card opens the same roster count as the card.
    // Other apps with no company filter → full employee adoption page.
    if (
      company === 'all'
      && !leadMode
      && !itsmMode
      && !isEmsLayout
      && !isP2pLayout
      && !isSolarLayout
      && !isPmLayout
      && !travelMode
    ) {
      const qs = focus === 'all' ? '' : `?focus=${encodeURIComponent(focus)}`;
      navigate(`/adoption${qs}`);
      return;
    }
    setAdoptionFocus(focus);
    setAdoptionOpen(true);
    window.requestAnimationFrame(() => {
      document.getElementById(ADOPTION_REPORT_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [appKind, company, isEmsLayout, isP2pLayout, isPmLayout, isSolarLayout, itsmCompanyMode, leadMode, navigate, travelMode]);

  const adoptionReportUsers = (
    leadMode
    || itsmCompanyMode
    || appKind === 'itsm'
    || isEmsLayout
    || isP2pLayout
    || isPmLayout
    || isSolarLayout
    || travelMode
  )
    ? ((isEmsLayout || travelMode || leadMode || itsmCompanyMode || isSolarLayout || isP2pLayout) ? userFilterPeople : adoptionFilterUsers)
    : workUsers;
  const usersCardCount = selectedUserAdoption
    ? selectedUserAdoption.all
    : travelEntityAdoption
      ? travelEntityAdoption.all
      : leadScopeAdoption
        ? leadScopeAdoption.all
        : adoptionUsersCount;

  const handleTopIssueUsersClick = useCallback((kind: 'sr' | 'incident') => {
    setKpiFocus(null);
    setTravelPackFocus(null);
    setSolarPackFocus(null);
    setPmPackFocus(null);
    setP2pPackFocus(null);
    setAdoptionOpen(false);
    setUsageReportOpen(false);
    setRecurringIssuesOpen(false);
    setRecordsRequester(null);
    setRecurringDrillKey(null);
    setRecurringDrillMetric(null);
    setRecurringMonthFocus(null);
    setTicketIssueFocus(null);
    setRecordsRequester(null);
    setRecordsStatus('all');
    setTopIssueDrillKey(null);
    setTopIssueDrillMetric(null);
    setTopIssueUsersFocus((prev) => {
      const next = prev === kind ? null : kind;
      if (next) {
        const sectionId = next === 'sr' ? ITSM_TOP_SR_USERS_ID : ITSM_TOP_INCIDENT_USERS_ID;
        window.requestAnimationFrame(() => {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
      return next;
    });
  }, []);

  const handleRecurringIssuesClick = useCallback(() => {
    setKpiFocus(null);
    setTravelPackFocus(null);
    setSolarPackFocus(null);
    setPmPackFocus(null);
    setP2pPackFocus(null);
    setAdoptionOpen(false);
    setUsageReportOpen(false);
    setTopIssueUsersFocus(null);
    setTopIssueDrillKey(null);
    setTopIssueDrillMetric(null);
    setRecordsRequester(null);
    setRecordsStatus('all');
    setRecurringIssuesOpen((prev) => {
      const next = !prev;
      if (!next) {
        setTicketIssueFocus(null);
        setRecurringDrillKey(null);
        setRecurringDrillMetric(null);
        setRecurringMonthFocus(null);
      }
      if (next) {
        window.requestAnimationFrame(() => {
          document.getElementById(ITSM_RECURRING_ISSUES_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
      return next;
    });
  }, []);

  const kpiLabels = data?.report_layout?.kpi_labels;
  const totalLabel = kpiLabels?.total || 'Total items';
  const openLabel = kpiLabels?.open || 'Open';
  const closedLabel = kpiLabels?.closed || 'Closed';
  const rejectedLabel = kpiLabels?.rejected || 'Rejected';
  const todayActivity = useMemo(
    () => countTodayActivity(
      useClientInventory ? ticketKpiRows : recordInventory,
      istTodayYmd(),
      { itsmStrict: itsmCompanyMode },
    ),
    [itsmCompanyMode, recordInventory, ticketKpiRows, useClientInventory],
  );
    const kpiSlaBreached = useMemo(() => {
    if (itsmCompanyMode) return countItsmSlaBreached(ticketKpiRows);
    if (isEmsLayout) return countEmsSlaBreached(ticketKpiRows);
    if (isSolarLayout) return countSolarSlaBreached(ticketKpiRows);
    if (isP2pLayout) return countP2pSlaBreached(ticketKpiRows);
    if (leadMode) return countLeadSlaBreached(ticketKpiRows);
    return 0;
  }, [isEmsLayout, isP2pLayout, isSolarLayout, itsmCompanyMode, leadMode, ticketKpiRows]);
  const pmSla = useMemo((): PmSlaReport | null => {
    if (!isPmLayout) return null;
    if (kpiRecords.length) return countPmSla(kpiRecords, { excludeBot: pmExcludeBot });
    if (pmExcludeBot) return null;
    return data?.metrics?.sla || null;
  }, [data?.metrics?.sla, isPmLayout, kpiRecords, pmExcludeBot]);
  const pmPortfolio = useMemo(() => {
    if (!isPmLayout) return data?.portfolio;
    const api = data?.portfolio;
    if (!useClientKpis) return api;
    const counted = countPmPortfolio(kpiRecords);
    const countedSpan = counted.tasks_total + counted.subtasks_total;
    if (countedSpan > 0) return counted;
    return api;
  }, [data?.portfolio, isPmLayout, kpiRecords, useClientKpis]);

  const pmCardRows = useMemo(() => {
    if (!isPmLayout || !pmPackFocus) return null;
    const counted = countPmPortfolio(kpiRecords);
    const clientHasRows = counted.tasks_total + counted.subtasks_total > 0;
    const base = clientHasRows
      ? kpiRecords
      : (stampedInventory.length ? stampedInventory : recordInventory);
    const projectState = buildPmProjectState(base);
    const packOpts = { excludeBot: pmExcludeBot };
    if (pmPackFocus.key === 'projects') {
      return listPmProjectRows(base, { key: 'projects', metric: pmPackFocus.metric }, projectState, packOpts);
    }
    return base.filter((row) => pmRowMatchesPack(row, pmPackFocus, projectState, packOpts));
  }, [isPmLayout, kpiRecords, pmExcludeBot, pmPackFocus, recordInventory, stampedInventory]);

  const solarCardRows = useMemo(() => {
    if (!isSolarLayout) return null;
    if (solarPackFocus) {
      return kpiRecords.filter((row) => solarRowMatchesPack(row, solarPackFocus.key, solarPackFocus.metric));
    }
    if (!kpiFocus) return null;
    if (kpiFocus === 'sla_breached') return kpiRecords.filter((row) => isSolarSlaBreached(row));
    if (kpiFocus === 'open' || kpiFocus === 'closed' || kpiFocus === 'rejected') {
      return kpiRecords.filter((row) => {
        const status = String(row.status || '').toLowerCase();
        if (kpiFocus === 'closed') return status === 'closed';
        if (kpiFocus === 'rejected') return status === 'rejected';
        return status !== 'closed' && status !== 'rejected';
      });
    }
    if (kpiFocus === 'total' || kpiFocus === 'opened_today' || kpiFocus === 'closed_today') return kpiRecords;
    return null;
  }, [isSolarLayout, kpiFocus, kpiRecords, solarPackFocus]);

  const solarPackCounts = useMemo(() => {
    if (useClientInventory) return solarPackCountsFromRecords(kpiRecords);
    const cats = data?.by_category || [];
    const pick = (name: 'Operation' | 'Finance') => {
      const hit = cats.find((row) => String(row.name || '').toLowerCase() === name.toLowerCase());
      return {
        open: Number(hit?.open || 0),
        closed: Number(hit?.closed || 0),
        rejected: Number(hit?.rejected || 0),
      };
    };
    return { operation: pick('Operation'), finance: pick('Finance') };
  }, [data?.by_category, kpiRecords, useClientInventory]);

  if (!isBackendApiMode()) {
    return (
      <div className="surface p-6 text-sm text-foreground-600">
        Switch to backend API mode to load the live application dashboard.
      </div>
    );
  }

  // Same Entity + Company on every dashboard (EMS / Lead included).
  const showEntityFilter = true;
  const showCompanyDropdown = showCompanyFilter;
  // IT Help Desk: no Department filter (Travel / EMS / PM still show it).
  const showDepartmentFilter = !itsmCompanyMode && departmentOptions.length > 0;

  const filterBar = (
    <ExecutiveDateFilterBar
      period={period}
      onPeriodChange={setPeriod}
      calendarYear={calendarYear}
      onCalendarYearChange={setCalendarYear}
      calendarMonth={calendarMonth}
      onCalendarMonthChange={setCalendarMonth}
      dateFrom={dateFrom}
      dateTo={dateTo}
      onDateFromChange={setDateFrom}
      onDateToChange={setDateTo}
      entity={entity}
      onEntityChange={showEntityFilter ? handleEntityChange : undefined}
      entityOptions={showEntityFilter ? entityOptions : undefined}
      entityLabel="Entity"
      company={company}
      onCompanyChange={showCompanyDropdown ? handleCompanyChange : undefined}
      companyOptions={showCompanyDropdown ? companyOptions : undefined}
      companyLabel={leadMode ? 'Website' : 'Company'}
      department={department}
      onDepartmentChange={showDepartmentFilter ? handleDepartmentChange : undefined}
      departmentOptions={showDepartmentFilter ? departmentOptions : undefined}
      user={userFilter}
      onUserChange={setUserFilter}
      userOptions={userFilterOptions}
      onClearFilters={clearFilters}
      embedLayout
      refreshing={refreshing}
      hideHints
    />
  );

  const embedHeroActions = (
    <>
      <button
        type="button"
        onClick={() => navigate(buildEmbedDashboardPath(routeAppId || app.id, embedReturnTo, searchParams), { replace: true })}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#EAF2FF] px-3 text-xs font-semibold text-[#3977BE] ring-1 ring-[#D0E0F5] hover:bg-[#DCE8FA]"
      >
        <LayoutDashboard className="h-3.5 w-3.5" />
        Full Engagement report
      </button>
      <button
        type="button"
        onClick={() => void refresh(true)}
        disabled={refreshing}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#D0E0F5] bg-white px-3 text-xs font-semibold text-[#3977BE] hover:bg-[#F8FBFF] disabled:opacity-60"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        Refresh dashboard
      </button>
    </>
  );

  // Paint KPIs as soon as dashboard payload arrives — do not block the whole page on full inventory.
  const showDashboardLoader = Boolean(loading && !data);

  return (
    <div className={`relative rounded-3xl p-1 ${NE_DASH_CLASS}${travelMode || isEmsLayout || isSolarLayout ? ' ne-dash-finance' : ''}`}>
      <DashboardLoadingOverlay
        show={showDashboardLoader}
        mode="fixed"
        label={inventoryLoading && data ? 'Loading records…' : 'Loading dashboard…'}
      />
      <div className={`space-y-4 ${showDashboardLoader ? 'invisible' : ''}`}>
        <EmbedDashboardHero
          actions={
            embed ? (
              embedHeroActions
            ) : (
              <button
                type="button"
                onClick={() => void refresh(true)}
                disabled={refreshing}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#D0E0F5] bg-white px-3 text-xs font-semibold text-[#3977BE] hover:bg-[#F8FBFF] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh dashboard
              </button>
            )
          }
          filters={filterBar}
        />

        {error && (
          <div className="flex gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">Dashboard failed to load</div>
              <div className="mt-0.5">{error}</div>
            </div>
          </div>
        )}

        {data && (
          <>
            {isPmLayout && pmDashPage ? (
              <div className="flex items-center justify-between gap-3">
                <div>
                  <button
                    type="button"
                    onClick={closePmDashPage}
                    className="inline-flex items-center gap-1 text-sm font-semibold text-[#3977BE] hover:underline"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Dashboard
                  </button>
                  <h2 className={`mt-1 ${NE_TYPE.sectionTitle}`}>{pmDashPage.title}</h2>
                </div>
              </div>
            ) : isPmLayout ? (
              <div className="space-y-5">
                <PmSection
                  appKind={appKind}
                  title="Today's task activity"
                  cards={[
                    {
                      label: 'Opened today',
                      value: todayActivity.opened,
                      styleIndex: 0,
                      active: kpiFocus === 'opened_today',
                      onClick: () => openPmDashPage('today', 'opened'),
                    },
                    {
                      label: 'Closed today',
                      value: todayActivity.closed,
                      styleIndex: 2,
                      active: kpiFocus === 'closed_today',
                      onClick: () => openPmDashPage('today', 'closed'),
                    },
                  ]}
                />
                <PmSection
                  appKind={appKind}
                  title="Projects"
                  hint="In Progress = at least one pending task · Completed = all linked tasks done · Overdue = at least one open task past its due date"
                  cards={[
                    {
                      label: 'Total projects',
                      value: displayDashCount(pmPortfolio?.projects_total),
                      styleIndex: 0,
                      active: pmPackFocus?.key === 'projects' && pmPackFocus?.metric === 'total',
                      onClick: () => handlePmPackClick('projects', 'total'),
                    },
                    {
                      label: 'In progress',
                      value: displayDashCount(pmPortfolio?.projects_open),
                      styleIndex: 1,
                      active: pmPackFocus?.key === 'projects' && pmPackFocus?.metric === 'open',
                      onClick: () => handlePmPackClick('projects', 'open'),
                    },
                    {
                      label: 'Completed projects',
                      value: displayDashCount(pmPortfolio?.projects_closed),
                      styleIndex: 2,
                      active: pmPackFocus?.key === 'projects' && pmPackFocus?.metric === 'closed',
                      onClick: () => handlePmPackClick('projects', 'closed'),
                    },
                    {
                      label: 'Overdue projects',
                      value: displayDashCount(pmSla?.projects.overdue),
                      styleIndex: 3,
                      active: pmPackFocus?.key === 'projects' && pmPackFocus?.metric === 'projects_overdue',
                      onClick: () => handlePmPackClick('projects', 'projects_overdue'),
                    },
                  ]}
                />
                <PmSection
                  appKind={appKind}
                  title="All tasks"
                  hint="Every task on Project Task process. SLA uses the due date in Asia/Kolkata, not the raw timestamp."
                  cards={[
                    {
                      label: 'Total tasks',
                      value: displayDashCount(pmPortfolio?.tasks_total),
                      styleIndex: 0,
                      active: pmPackFocus?.key === 'tasks' && pmPackFocus?.metric === 'total',
                      onClick: () => handlePmPackClick('tasks', 'total'),
                    },
                    {
                      label: 'In progress',
                      value: displayDashCount(pmPortfolio?.tasks_open),
                      styleIndex: 1,
                      active: pmPackFocus?.key === 'tasks' && pmPackFocus?.metric === 'open',
                      onClick: () => handlePmPackClick('tasks', 'open'),
                    },
                    {
                      label: 'Completed',
                      value: displayDashCount(pmPortfolio?.tasks_closed),
                      styleIndex: 2,
                      active: pmPackFocus?.key === 'tasks' && pmPackFocus?.metric === 'closed',
                      onClick: () => handlePmPackClick('tasks', 'closed'),
                    },
                    {
                      label: 'SLA Breached',
                      value: displayDashCount(pmSla?.tasks.breached_total),
                      styleIndex: 3,
                      active: pmPackFocus?.key === 'tasks' && pmPackFocus?.metric === 'sla_breached',
                      onClick: () => handlePmPackClick('tasks', 'sla_breached'),
                    },
                    {
                      label: 'At Risk (next 3 days)',
                      value: displayDashCount(pmSla?.tasks.at_risk),
                      styleIndex: 5,
                      active: pmPackFocus?.key === 'tasks' && pmPackFocus?.metric === 'at_risk',
                      onClick: () => handlePmPackClick('tasks', 'at_risk'),
                    },
                  ]}
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-0.5 text-[11px] text-slate-500 sm:text-xs">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 rounded border-slate-300"
                      checked={pmExcludeBot}
                      onChange={(event) => setPmExcludeBot(event.target.checked)}
                    />
                    Exclude BOT and test tasks
                  </label>
                  <span>
                    {pmExcludeBot
                      ? `${displayDashCount(pmSla?.tasks.bot_breached)} excluded from SLA Breached`
                      : `BOT and test tasks included (${displayDashCount(pmSla?.tasks.bot_breached)} in SLA Breached)`}
                  </span>
                  {pmSla?.late_note ? <span>{pmSla.late_note}</span> : null}
                </div>
                <PmSection
                  appKind={appKind}
                  title="Individual tasks"
                  hint="Tasks with no linked Project ID — stand-alone work"
                  cards={[
                    {
                      label: 'Total individual',
                      value: displayDashCount(pmPortfolio?.individual_total),
                      styleIndex: 0,
                      active: pmPackFocus?.key === 'individual' && pmPackFocus?.metric === 'total',
                      onClick: () => handlePmPackClick('individual', 'total'),
                    },
                    {
                      label: 'In progress',
                      value: displayDashCount(pmPortfolio?.individual_open),
                      styleIndex: 1,
                      active: pmPackFocus?.key === 'individual' && pmPackFocus?.metric === 'open',
                      onClick: () => handlePmPackClick('individual', 'open'),
                    },
                    {
                      label: 'Completed',
                      value: displayDashCount(pmPortfolio?.individual_closed),
                      styleIndex: 2,
                      active: pmPackFocus?.key === 'individual' && pmPackFocus?.metric === 'closed',
                      onClick: () => handlePmPackClick('individual', 'closed'),
                    },
                  ]}
                />
                <PmSection
                  appKind={appKind}
                  title="Sub-tasks"
                  hint="Child work under a parent task (Sub Task process)"
                  cards={[
                    {
                      label: 'Total sub-tasks',
                      value: displayDashCount(pmPortfolio?.subtasks_total),
                      styleIndex: 0,
                      active: pmPackFocus?.key === 'subtasks' && pmPackFocus?.metric === 'total',
                      onClick: () => handlePmPackClick('subtasks', 'total'),
                    },
                    {
                      label: 'In progress',
                      value: displayDashCount(pmPortfolio?.subtasks_open),
                      styleIndex: 1,
                      active: pmPackFocus?.key === 'subtasks' && pmPackFocus?.metric === 'open',
                      onClick: () => handlePmPackClick('subtasks', 'open'),
                    },
                    {
                      label: 'Completed',
                      value: displayDashCount(pmPortfolio?.subtasks_closed),
                      styleIndex: 2,
                      active: pmPackFocus?.key === 'subtasks' && pmPackFocus?.metric === 'closed',
                      onClick: () => handlePmPackClick('subtasks', 'closed'),
                    },
                    {
                      label: 'SLA Breached',
                      value: displayDashCount(pmSla?.subtasks.breached_total),
                      styleIndex: 3,
                      active: pmPackFocus?.key === 'subtasks' && pmPackFocus?.metric === 'sla_breached',
                      onClick: () => handlePmPackClick('subtasks', 'sla_breached'),
                    },
                  ]}
                />
              </div>
            ) : travelMode ? (
              <div className="space-y-5">
                <div className={neKpiBalancedGridClass(isSolarLayout ? 11 : 10)}>
                  <KpiCard
                    label={totalLabel}
                    value={displayDashCount(kpiTotal)}
                    styleIndex={0}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'total'}
                    onClick={() => handleKpiClick('total')}
                  />
                  <KpiCard
                    label={openLabel}
                    value={displayDashCount(kpiOpen)}
                    styleIndex={1}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'open'}
                    onClick={() => handleKpiClick('open')}
                  />
                  <KpiCard
                    label={closedLabel}
                    value={displayDashCount(kpiClosed)}
                    styleIndex={2}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'closed'}
                    onClick={() => handleKpiClick('closed')}
                  />
                  <KpiCard
                    label={rejectedLabel}
                    value={displayDashCount(kpiRejected)}
                    styleIndex={3}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'rejected'}
                    onClick={() => handleKpiClick('rejected')}
                  />
                  <KpiCard
                    label="Opened today"
                    value={displayDashCount(todayActivity.opened)}
                    styleIndex={0}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'opened_today'}
                    onClick={() => handleKpiClick('opened_today')}
                  />
                  <KpiCard
                    label="Closed today"
                    value={displayDashCount(todayActivity.closed)}
                    styleIndex={2}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'closed_today'}
                    onClick={() => handleKpiClick('closed_today')}
                  />
                  <EmbedKpiCard
                    label="Adoption · overall"
                    value={adoptionOverall}
                    suffix="%"
                    themes={[EMBED_ADOPTION_THEME]}
                    styleIndex={0}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'ever'}
                    onClick={() => handleAdoptionClick('ever')}
                  />
                  <EmbedKpiCard
                    label="Users"
                    value={usersCardCount}
                    icon={Users}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={1}
                    surface="white"
                    active={usageReportOpen}
                    onClick={() => {
                      setKpiFocus(null);
                      setTravelPackFocus(null);
                      setAdoptionOpen(false);
                      setRecordsStatus('all');
                      setUsageReportOpen(true);
                      window.setTimeout(() => {
                        document.getElementById(TRAVEL_USAGE_REPORT_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }, 40);
                    }}
                  />
                  <EmbedKpiCard
                    label="Signed in today"
                    value={signedInToday}
                    icon={UserCheck}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={2}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'today'}
                    onClick={() => handleAdoptionClick('today')}
                  />
                  <EmbedKpiCard
                    label="Adoption today"
                    value={adoptionToday}
                    suffix="%"
                    icon={Sparkles}
                    themes={[EMBED_ADOPTION_THEME]}
                    styleIndex={0}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'today'}
                    onClick={() => handleAdoptionClick('today')}
                  />
                </div>
                {usageReportOpen ? (
                  <TravelUserUsageReport
                    people={usageReportPeople}
                    records={kpiRecords}
                    description="Who used the app on the day and each person's travel requests. A sign-in lasts a week, so used the app means they opened it that day. Usage is recorded from Sat, 21 Nov; days before that show as not used."
                    roleFallback="Travel user"
                    filePrefix="travel-user-usage"
                    usedLabel="Used the app"
                    unusedLabel="Not used"
                    initialFilter="everyone"
                    isOverdue={travelUsageOverdue}
                    taskCards
                    describeOpenTask={travelUsageTask}
                  />
                ) : null}
                {TRAVEL_PROCESS_SECTIONS.map((section) => {
                  const rows = kpiRecords.filter((r) => section.match.test(String(r.process_id || r.subject || '')));
                  const total = rows.length;
                  const open = countByStatus(rows, 'open');
                  const closed = countByStatus(rows, 'closed');
                  const packActive = (metric: TravelPackMetric) => (
                    travelPackFocus?.key === section.kind && travelPackFocus?.metric === metric
                  );
                  if (section.kind === 'booking') {
                    const slaBreached = countTravelAirSlaBreached(rows);
                    return (
                      <NeFinanceProcessCard
                        key={section.kind}
                        title={section.title}
                        hint="All booking data in the current filters"
                        icon={section.icon}
                        styleIndex={section.styleIndex}
                        metrics={[
                          { label: 'Total', value: total, hint: requestsSub(total), active: packActive('total'), onClick: () => handleTravelPackClick('booking', 'total') },
                          { label: 'Open', value: open, active: packActive('open'), onClick: () => handleTravelPackClick('booking', 'open') },
                          { label: 'Closed', value: closed, active: packActive('closed'), onClick: () => handleTravelPackClick('booking', 'closed') },
                          { label: 'Booked', value: amountTotals.booking, format: 'inr', hint: requestsSub(total), icon: CalendarCheck, styleIndex: 0, active: packActive('amount'), onClick: () => handleTravelPackClick('booking', 'amount') },
                          {
                            label: 'SLA breached',
                            value: slaBreached,
                            active: packActive('sla_breached'),
                            onClick: () => handleTravelPackClick('booking', 'sla_breached'),
                          },
                        ]}
                      />
                    );
                  }
                  const submitted = section.kind === 'advance' ? amountTotals.advance : amountTotals.claimed;
                  const claimedAmt = sumRecordAmount(rows, 'closed');
                  const lastMetric = claimedAmt > 0
                    ? { label: 'Claimed', value: claimedAmt, format: 'inr' as const, hint: requestsSub(closed), icon: Receipt, styleIndex: 1, active: packActive('amount'), onClick: () => handleTravelPackClick(section.kind, 'amount') }
                    : { label: 'Submitted', value: submitted, format: 'inr' as const, hint: requestsSub(total), active: packActive('amount'), onClick: () => handleTravelPackClick(section.kind, 'amount') };
                  const slaBreached = countTravelDeadlineSlaBreached(rows);
                  return (
                    <NeFinanceProcessCard
                      key={section.kind}
                      title={section.title}
                      hint="Submitted and claimed amounts from the current filters"
                      icon={section.icon}
                      styleIndex={section.styleIndex}
                      metrics={[
                        { label: 'Total', value: total, hint: requestsSub(total), active: packActive('total'), onClick: () => handleTravelPackClick(section.kind, 'total') },
                        { label: 'Open', value: open, active: packActive('open'), onClick: () => handleTravelPackClick(section.kind, 'open') },
                        { label: 'Closed', value: closed, active: packActive('closed'), onClick: () => handleTravelPackClick(section.kind, 'closed') },
                        lastMetric,
                        {
                          label: 'SLA breached',
                          value: slaBreached,
                          active: packActive('sla_breached'),
                          onClick: () => handleTravelPackClick(section.kind, 'sla_breached'),
                        },
                      ]}
                    />
                  );
                })}
              </div>
            ) : isP2pLayout ? (
              <div className="space-y-5">
                <PmSection
                  appKind={appKind}
                  title="Overall"
                  cards={[
                    {
                      label: totalLabel || 'Total items',
                      value: kpiTotal,
                      styleIndex: 0,
                      active: kpiFocus === 'total',
                      onClick: () => handleKpiClick('total'),
                    },
                    {
                      label: 'Opened today',
                      value: todayActivity.opened,
                      styleIndex: 0,
                      active: kpiFocus === 'opened_today',
                      onClick: () => handleKpiClick('opened_today'),
                    },
                    {
                      label: 'Closed today',
                      value: todayActivity.closed,
                      styleIndex: 2,
                      active: kpiFocus === 'closed_today',
                      onClick: () => handleKpiClick('closed_today'),
                    },
                    {
                      label: 'SLA Breached',
                      value: kpiSlaBreached,
                      styleIndex: 3,
                      active: kpiFocus === 'sla_breached',
                      onClick: () => handleKpiClick('sla_breached'),
                    },
                  ]}
                />
                {p2pDocRows.map((row) => {
                  const packKey = p2pPackKindFromRow(row);
                  const packActive = (metric: P2pPackMetric) => (
                    p2pPackFocus?.key === packKey && p2pPackFocus?.metric === metric
                  );
                  return (
                    <PmSection
                      appKind={appKind}
                      key={row.key}
                      title="Purchase orders"
                      hint="Approved and in-flight purchase orders"
                      cards={[
                        {
                          label: `Total ${row.short}s`,
                          value: row.total,
                          styleIndex: 0,
                          active: packActive('total'),
                          onClick: () => handleP2pPackClick(packKey, 'total'),
                        },
                        {
                          label: `Open ${row.short}s`,
                          value: row.open,
                          styleIndex: 1,
                          active: packActive('open'),
                          onClick: () => handleP2pPackClick(packKey, 'open'),
                        },
                        {
                          label: `Closed ${row.short}s`,
                          value: row.closed,
                          styleIndex: 2,
                          active: packActive('closed'),
                          onClick: () => handleP2pPackClick(packKey, 'closed'),
                        },
                        {
                          label: `Rejected ${row.short}s`,
                          value: row.rejected,
                          styleIndex: 3,
                          active: packActive('rejected'),
                          onClick: () => handleP2pPackClick(packKey, 'rejected'),
                        },
                      ]}
                    />
                  );
                })}
              </div>
            ) : isEmsLayout ? (
              <div className="space-y-5">
                <div className={neKpiBalancedGridClass(11)}>
                  <KpiCard
                    label={totalLabel}
                    value={displayDashCount(kpiTotal)}
                    styleIndex={0}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'total'}
                    onClick={() => handleKpiClick('total')}
                  />
                  <KpiCard
                    label={openLabel}
                    value={displayDashCount(kpiOpen)}
                    styleIndex={1}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'open'}
                    onClick={() => handleKpiClick('open')}
                  />
                  <KpiCard
                    label={closedLabel}
                    value={displayDashCount(kpiClosed)}
                    styleIndex={2}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'closed'}
                    onClick={() => handleKpiClick('closed')}
                  />
                  <KpiCard
                    label={rejectedLabel}
                    value={displayDashCount(kpiRejected)}
                    styleIndex={3}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'rejected'}
                    onClick={() => handleKpiClick('rejected')}
                  />
                  <KpiCard
                    label="Opened today"
                    value={displayDashCount(todayActivity.opened)}
                    styleIndex={0}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'opened_today'}
                    onClick={() => handleKpiClick('opened_today')}
                  />
                  <KpiCard
                    label="Closed today"
                    value={displayDashCount(todayActivity.closed)}
                    styleIndex={2}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'closed_today'}
                    onClick={() => handleKpiClick('closed_today')}
                  />
                  <KpiCard
                    label="SLA Breached"
                    value={displayDashCount(kpiSlaBreached)}
                    styleIndex={3}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'sla_breached'}
                    onClick={() => handleKpiClick('sla_breached')}
                  />
                  <EmbedKpiCard
                    label="Adoption · overall"
                    value={adoptionOverall}
                    suffix="%"
                    themes={[EMBED_ADOPTION_THEME]}
                    styleIndex={0}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'ever'}
                    onClick={() => handleAdoptionClick('ever')}
                  />
                  <EmbedKpiCard
                    label="Users"
                    value={usersCardCount}
                    icon={Users}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={1}
                    surface="white"
                    active={usageReportOpen}
                    onClick={() => {
                      setKpiFocus(null);
                      setTravelPackFocus(null);
                      setAdoptionOpen(false);
                      setRecordsStatus('all');
                      setUsageReportOpen(true);
                      window.setTimeout(() => {
                        document.getElementById(TRAVEL_USAGE_REPORT_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }, 40);
                    }}
                  />
                  <EmbedKpiCard
                    label="Signed in today"
                    value={signedInToday}
                    icon={UserCheck}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={2}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'today'}
                    onClick={() => handleAdoptionClick('today')}
                  />
                  <EmbedKpiCard
                    label="Adoption today"
                    value={adoptionToday}
                    suffix="%"
                    icon={Sparkles}
                    themes={[EMBED_ADOPTION_THEME]}
                    styleIndex={0}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'today'}
                    onClick={() => handleAdoptionClick('today')}
                  />
                </div>
                {usageReportOpen ? (
                  <TravelUserUsageReport
                    people={uniqueUsagePeople(usageReportPeople)}
                    records={kpiRecords}
                    description="Who used the app on the day and each person's expense claims. A sign-in lasts a week, so used the app means they opened it that day. Usage is recorded from Sat, 21 Nov; days before that show as not used."
                    roleFallback="Expense user"
                    filePrefix="expense-user-usage"
                    usedLabel="Used the app"
                    unusedLabel="Not used"
                    initialFilter="everyone"
                    isOverdue={isEmsSlaBreached}
                    taskCards
                    describeOpenTask={emsUsageTask}
                  />
                ) : null}
                <NeFinanceProcessCard
                  title="Claims"
                  hint="Amount and claim count from filtered records — click a cell to filter the table"
                  icon={Receipt}
                  styleIndex={0}
                  metrics={[
                    { label: 'Total submitted', value: amountTotals.all, format: 'inr', hint: claimsSub(kpiTotal), active: kpiFocus === 'total', onClick: () => handleKpiClick('total') },
                    { label: 'Pending review', value: amountTotals.open, format: 'inr', hint: claimsSub(kpiOpen), active: kpiFocus === 'open', onClick: () => handleKpiClick('open') },
                    { label: 'Approved', value: amountTotals.closed, format: 'inr', hint: claimsSub(kpiClosed), active: kpiFocus === 'closed', onClick: () => handleKpiClick('closed') },
                    { label: 'Rejected', value: amountTotals.rejected, format: 'inr', hint: claimsSub(kpiRejected), icon: XCircle, active: kpiFocus === 'rejected', onClick: () => handleKpiClick('rejected') },
                  ]}
                />
              </div>
            ) : itsmCompanyMode ? (
              <div className="space-y-2.5 sm:space-y-4 md:space-y-5">
                {/* Row 1 — ticket KPIs */}
                <div className={neKpiSingleRowClass(7)}>
                  <KpiCard
                    label={totalLabel}
                    value={displayDashCount(kpiTotal)}
                    styleIndex={0}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'total'}
                    onClick={() => handleKpiClick('total')}
                  />
                  <KpiCard
                    label={openLabel}
                    value={displayDashCount(kpiOpen)}
                    styleIndex={1}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'open'}
                    onClick={() => handleKpiClick('open')}
                  />
                  <KpiCard
                    label={closedLabel}
                    value={displayDashCount(kpiClosed)}
                    styleIndex={2}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'closed'}
                    onClick={() => handleKpiClick('closed')}
                  />
                  <KpiCard
                    label={rejectedLabel}
                    value={displayDashCount(kpiRejected)}
                    styleIndex={3}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'rejected'}
                    onClick={() => handleKpiClick('rejected')}
                  />
                  <KpiCard
                    label="Opened today"
                    value={displayDashCount(todayActivity.opened)}
                    styleIndex={0}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'opened_today'}
                    onClick={() => handleKpiClick('opened_today')}
                  />
                  <KpiCard
                    label="Closed today"
                    value={displayDashCount(todayActivity.closed)}
                    styleIndex={2}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'closed_today'}
                    onClick={() => handleKpiClick('closed_today')}
                  />
                  <KpiCard
                    label="SLA Breached"
                    value={displayDashCount(kpiSlaBreached)}
                    styleIndex={3}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'sla_breached'}
                    onClick={() => handleKpiClick('sla_breached')}
                  />
                </div>
                {/* Row 2 — adoption */}
                <div className={neKpiSingleRowClass(4)}>
                  <EmbedKpiCard
                    label="Adoption · overall"
                    value={adoptionOverall}
                    suffix="%"
                    themes={[EMBED_ADOPTION_THEME]}
                    styleIndex={0}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'ever'}
                    onClick={() => handleAdoptionClick('ever')}
                  />
                  <EmbedKpiCard
                    label="Users"
                    value={usersCardCount}
                    icon={Users}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={1}
                    surface="white"
                    active={usageReportOpen}
                    onClick={() => {
                      setKpiFocus(null);
                      setTopIssueUsersFocus(null);
                      setRecurringIssuesOpen(false);
                      setAdoptionOpen(false);
                      setRecordsStatus('all');
                      setUsageReportOpen(true);
                      window.setTimeout(() => {
                        document.getElementById(TRAVEL_USAGE_REPORT_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }, 40);
                    }}
                  />
                  <EmbedKpiCard
                    label="Signed in today"
                    value={signedInToday}
                    icon={UserCheck}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={2}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'today'}
                    onClick={() => handleAdoptionClick('today')}
                  />
                  <EmbedKpiCard
                    label="Adoption today"
                    value={adoptionToday}
                    suffix="%"
                    icon={Sparkles}
                    themes={[EMBED_ADOPTION_THEME]}
                    styleIndex={0}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'today'}
                    onClick={() => handleAdoptionClick('today')}
                  />
                </div>
                {usageReportOpen ? (
                  <TravelUserUsageReport
                    people={usageReportPeople}
                    records={kpiRecords}
                    description="Who used the app on the day and each person's help desk tickets. A sign-in lasts a week, so used the app means they opened it that day. Usage is recorded from Sat, 21 Nov; days before that show as not used."
                    roleFallback="Help desk user"
                    filePrefix="itsm-user-usage"
                    usedLabel="Used the app"
                    unusedLabel="Not used"
                    initialFilter="everyone"
                    isOverdue={itsmUsageOverdue}
                    taskCards
                    describeOpenTask={itsmUsageTask}
                  />
                ) : null}
                {/* Row 3 — top issues by request type + recurring */}
                <div className={neKpiSingleRowClass(3)}>
                  <EmbedKpiCard
                    label="Top 10 service request"
                    value={itsmTopSrUsers.length}
                    icon={AlertTriangle}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={1}
                    surface="white"
                    active={topIssueUsersFocus === 'sr'}
                    onClick={() => handleTopIssueUsersClick('sr')}
                  />
                  <EmbedKpiCard
                    label="Top 10 incident"
                    value={itsmTopIncidentUsers.length}
                    icon={AlertTriangle}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={3}
                    surface="white"
                    active={topIssueUsersFocus === 'incident'}
                    onClick={() => handleTopIssueUsersClick('incident')}
                  />
                  <EmbedKpiCard
                    label="Recurring issues"
                    value={itsmRecurringLatestCount}
                    icon={Repeat}
                    themes={EMBED_KPI_THEMES}
                    styleIndex={2}
                    surface="white"
                    active={recurringIssuesOpen}
                    onClick={handleRecurringIssuesClick}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-5">
              <div className={neKpiBalancedGridClass(isSolarLayout || leadMode ? 11 : 10)}>
                <KpiCard
                  label={totalLabel}
                  value={displayDashCount(kpiTotal)}
                  styleIndex={0}
                  embed
                  appKind={appKind}
                  active={kpiFocus === 'total'}
                  onClick={() => handleKpiClick('total')}
                />
                <KpiCard
                  label={openLabel}
                  value={displayDashCount(kpiOpen)}
                  styleIndex={1}
                  embed
                  appKind={appKind}
                  active={kpiFocus === 'open'}
                  onClick={() => handleKpiClick('open')}
                />
                <KpiCard
                  label={closedLabel}
                  value={displayDashCount(kpiClosed)}
                  styleIndex={2}
                  embed
                  appKind={appKind}
                  active={kpiFocus === 'closed'}
                  onClick={() => handleKpiClick('closed')}
                />
                <KpiCard
                  label={rejectedLabel}
                  value={displayDashCount(kpiRejected)}
                  styleIndex={3}
                  embed
                  appKind={appKind}
                  active={kpiFocus === 'rejected'}
                  onClick={() => handleKpiClick('rejected')}
                />
                <KpiCard
                  label="Opened today"
                  value={displayDashCount(todayActivity.opened)}
                  styleIndex={0}
                  embed
                  appKind={appKind}
                  active={kpiFocus === 'opened_today'}
                  onClick={() => handleKpiClick('opened_today')}
                />
                <KpiCard
                  label="Closed today"
                  value={displayDashCount(todayActivity.closed)}
                  styleIndex={2}
                  embed
                  appKind={appKind}
                  active={kpiFocus === 'closed_today'}
                  onClick={() => handleKpiClick('closed_today')}
                />
                {isSolarLayout || leadMode ? (
                  <KpiCard
                    label="SLA Breached"
                    value={displayDashCount(kpiSlaBreached)}
                    styleIndex={3}
                    embed
                    appKind={appKind}
                    active={kpiFocus === 'sla_breached'}
                    onClick={() => handleKpiClick('sla_breached')}
                  />
                ) : null}
                {!isP2pLayout ? (
                  <EmbedKpiCard
                    label="Adoption · overall"
                    value={adoptionOverall}
                    suffix="%"
                    themes={[EMBED_ADOPTION_THEME]}
                    styleIndex={0}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'ever'}
                    onClick={() => handleAdoptionClick('ever')}
                  />
                ) : (
                  <EmbedKpiCard
                    label="Users · P2P app"
                    value={usersCardCount}
                    icon={Users}
                    themes={[EMBED_ADOPTION_THEME]}
                    styleIndex={0}
                    surface="white"
                    active={adoptionOpen && adoptionFocus === 'all'}
                    onClick={() => handleAdoptionClick('all')}
                  />
                )}
                <EmbedKpiCard
                  label="Users"
                  value={usersCardCount}
                  icon={Users}
                  themes={EMBED_KPI_THEMES}
                  styleIndex={1}
                  surface="white"
                  active={(leadMode || isSolarLayout) ? usageReportOpen : adoptionOpen && adoptionFocus === 'all'}
                  onClick={() => {
                    if (!leadMode && !isSolarLayout) {
                      handleAdoptionClick('all');
                      return;
                    }
                    setKpiFocus(null);
                    setSolarPackFocus(null);
                    setAdoptionOpen(false);
                    setRecordsStatus('all');
                    setUsageReportOpen(true);
                    window.setTimeout(() => {
                      document.getElementById(TRAVEL_USAGE_REPORT_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }, 40);
                  }}
                />
                <EmbedKpiCard
                  label="Signed in today"
                  value={signedInToday}
                  icon={UserCheck}
                  themes={EMBED_KPI_THEMES}
                  styleIndex={2}
                  surface="white"
                  active={adoptionOpen && adoptionFocus === 'today'}
                  onClick={() => handleAdoptionClick('today')}
                />
                <EmbedKpiCard
                  label="Adoption today"
                  value={adoptionToday}
                  suffix="%"
                  icon={Sparkles}
                  themes={[EMBED_ADOPTION_THEME]}
                  styleIndex={0}
                  surface="white"
                  active={adoptionOpen && adoptionFocus === 'today'}
                  onClick={() => handleAdoptionClick('today')}
                />
              </div>
              {leadMode && usageReportOpen ? (
                <TravelUserUsageReport
                  people={usageReportPeople}
                  records={kpiRecords}
                  description="Who used the app on the day and each person's leads. A sign-in lasts a week, so used the app means they opened it that day. Usage is recorded from Sat, 21 Nov; days before that show as not used."
                  roleFallback="Lead user"
                  filePrefix="lead-user-usage"
                  usedLabel="Used the app"
                  unusedLabel="Not used"
                  initialFilter="everyone"
                  isOverdue={leadUsageOverdue}
                  taskCards
                  describeOpenTask={leadUsageTask}
                />
              ) : null}
              {isSolarLayout && usageReportOpen ? (
                <TravelUserUsageReport
                  people={usageReportPeople}
                  records={kpiRecords}
                  description="Who used the app on the day and each person's solar claims. A sign-in lasts a week, so used the app means they opened it that day. Usage is recorded from Sat, 21 Nov; days before that show as not used."
                  roleFallback="Solar user"
                  filePrefix="solar-user-usage"
                  usedLabel="Used the app"
                  unusedLabel="Not used"
                  initialFilter="everyone"
                  isOverdue={isSolarSlaBreached}
                  taskCards
                  describeOpenTask={solarUsageTask}
                />
              ) : null}
              {isSolarLayout ? (
                <>
                  <NeFinanceProcessCard
                    title="Operation"
                    hint="Start → HO Review → VP Approval. Closed = moved to Finance. Rejected uses the last real step."
                    icon={Sun}
                    styleIndex={0}
                    metrics={[
                      {
                        label: 'Open',
                        value: solarPackCounts.operation.open,
                        active: solarPackFocus?.key === 'operation' && solarPackFocus?.metric === 'open',
                        onClick: () => handleSolarPackClick('operation', 'open'),
                      },
                      {
                        label: 'Closed',
                        value: solarPackCounts.operation.closed,
                        active: solarPackFocus?.key === 'operation' && solarPackFocus?.metric === 'closed',
                        onClick: () => handleSolarPackClick('operation', 'closed'),
                      },
                      {
                        label: 'Rejected',
                        value: solarPackCounts.operation.rejected,
                        icon: XCircle,
                        styleIndex: 3,
                        active: solarPackFocus?.key === 'operation' && solarPackFocus?.metric === 'rejected',
                        onClick: () => handleSolarPackClick('operation', 'rejected'),
                      },
                    ]}
                  />
                  <NeFinanceProcessCard
                    title="Finance"
                    hint="BU Approval onward. Rejected uses the last real step — not a Rejected stage."
                    icon={Landmark}
                    styleIndex={1}
                    metrics={[
                      {
                        label: 'Open',
                        value: solarPackCounts.finance.open,
                        active: solarPackFocus?.key === 'finance' && solarPackFocus?.metric === 'open',
                        onClick: () => handleSolarPackClick('finance', 'open'),
                      },
                      {
                        label: 'Closed',
                        value: solarPackCounts.finance.closed,
                        active: solarPackFocus?.key === 'finance' && solarPackFocus?.metric === 'closed',
                        onClick: () => handleSolarPackClick('finance', 'closed'),
                      },
                      {
                        label: 'Rejected',
                        value: solarPackCounts.finance.rejected,
                        icon: XCircle,
                        styleIndex: 3,
                        active: solarPackFocus?.key === 'finance' && solarPackFocus?.metric === 'rejected',
                        onClick: () => handleSolarPackClick('finance', 'rejected'),
                      },
                    ]}
                  />
                </>
              ) : null}
              </div>
            )}

            {isPmLayout || isP2pLayout ? (
            <>
            {!(isPmLayout && pmDashPage) ? (
            <div className={neKpiBalancedGridClass(4)}>
              <EmbedKpiCard
                label="Adoption · overall"
                value={adoptionOverall}
                suffix="%"
                themes={[EMBED_ADOPTION_THEME]}
                styleIndex={0}
                surface="white"
                active={adoptionOpen && adoptionFocus === 'ever'}
                onClick={() => (isPmLayout ? openPmDashPage('adoption', 'ever') : handleAdoptionClick('ever'))}
              />
              {isP2pLayout ? (
                <EmbedKpiCard
                  label="Users · P2P app"
                  value={usersCardCount}
                  icon={Users}
                  themes={EMBED_KPI_THEMES}
                  styleIndex={1}
                  surface="white"
                  active={usageReportOpen}
                  onClick={() => {
                    setKpiFocus(null);
                    setP2pPackFocus(null);
                    setAdoptionOpen(false);
                    setRecordsStatus('all');
                    setUsageReportOpen(true);
                    window.setTimeout(() => {
                      document.getElementById(TRAVEL_USAGE_REPORT_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }, 40);
                  }}
                />
              ) : (
                <EmbedKpiCard
                  label="Users"
                  value={usersCardCount}
                  icon={Users}
                  themes={EMBED_KPI_THEMES}
                  styleIndex={1}
                  surface="white"
                  active={usageReportOpen}
                  onClick={() => openPmDashPage('users')}
                />
              )}
              <EmbedKpiCard
                label="Signed in today"
                value={signedInToday}
                icon={UserCheck}
                themes={EMBED_KPI_THEMES}
                styleIndex={2}
                surface="white"
                active={adoptionOpen && adoptionFocus === 'today'}
                onClick={() => (isPmLayout ? openPmDashPage('signed', 'today') : handleAdoptionClick('today'))}
              />
              <EmbedKpiCard
                label="Adoption today"
                value={adoptionToday}
                suffix="%"
                icon={Sparkles}
                themes={[EMBED_ADOPTION_THEME]}
                styleIndex={0}
                surface="white"
                active={adoptionOpen && adoptionFocus === 'today'}
                onClick={() => (isPmLayout ? openPmDashPage('adoption', 'today') : handleAdoptionClick('today'))}
              />
            </div>
            ) : null}
            {isP2pLayout && usageReportOpen ? (
              <TravelUserUsageReport
                people={usageReportPeople}
                records={kpiRecords}
                description="Who used the app on the day and each person's purchase orders. A sign-in lasts a week, so used the app means they opened it that day. Usage is recorded from Sat, 21 Nov; days before that show as not used."
                roleFallback="P2P user"
                filePrefix="p2p-user-usage"
                usedLabel="Used the app"
                unusedLabel="Not used"
                initialFilter="everyone"
                isOverdue={p2pUsageOverdue}
                taskCards
                describeOpenTask={p2pUsageTask}
              />
            ) : null}
            {isPmLayout && usageReportOpen ? (
              <TravelUserUsageReport
                people={usageReportPeople}
                records={kpiRecords}
                description="Who used the app on the day and each person's project tasks. A sign-in lasts a week, so used the app means they opened it that day. Usage is recorded from Sat, 21 Nov; days before that show as not used."
                roleFallback="Project user"
                filePrefix="pm-user-usage"
                usedLabel="Used the app"
                unusedLabel="Not used"
                initialFilter="everyone"
                isOverdue={pmUsageOverdue}
                taskCards
                describeOpenTask={pmUsageTask}
              />
            ) : null}
            </>
            ) : null}

            {itsmCompanyMode ? (
              <ItsmTopIssueUsersCard
                users={itsmTopSrUsers}
                open={topIssueUsersFocus === 'sr'}
                onSelectUser={handleSelectTopIssueUser}
                onSelectUserMetric={handleSelectTopIssueUserOverallMetric}
                onSelectIssue={handleSelectTopIssueUserIssue}
                onSelectIssueMetric={handleSelectTopIssueUserMetric}
                activeIssueKey={topIssueDrillKey}
                activeMetric={topIssueDrillMetric}
                title="Top users · Service Request"
                hint="Names are Requester Name · click for Open / Closed / SLA"
                sectionId={ITSM_TOP_SR_USERS_ID}
              />
            ) : null}

            {itsmCompanyMode ? (
              <ItsmTopIssueUsersCard
                users={itsmTopIncidentUsers}
                open={topIssueUsersFocus === 'incident'}
                onSelectUser={handleSelectTopIssueUser}
                onSelectUserMetric={handleSelectTopIssueUserOverallMetric}
                onSelectIssue={handleSelectTopIssueUserIssue}
                onSelectIssueMetric={handleSelectTopIssueUserMetric}
                activeIssueKey={topIssueDrillKey}
                activeMetric={topIssueDrillMetric}
                title="Top users · Incident"
                hint="Names are Requester Name · click for Open / Closed / SLA"
                sectionId={ITSM_TOP_INCIDENT_USERS_ID}
              />
            ) : null}

            {itsmCompanyMode ? (
              <ItsmRecurringIssuesCard
                table={itsmRecurringTable}
                open={recurringIssuesOpen}
                activeKey={recurringDrillKey}
                activeMetric={recurringDrillMetric}
                onSelectMonth={handleSelectRecurringMonth}
                onSelectMonthMetric={handleSelectRecurringMonthMetric}
                onSelectRow={handleSelectRecurringRow}
                onSelectRowMetric={handleSelectRecurringRowMetric}
              />
            ) : null}

            <div id={APP_RECORDS_SECTION_ID} ref={misSectionRef}>
            <EmbedAppRecordsTable
              key={
                travelMode
                  ? `tv-${travelPackFocus?.key || 'all'}-${travelPackFocus?.metric || recordsStatus}`
                  : isSolarLayout
                    ? `sl-${solarPackFocus?.key || 'all'}-${solarPackFocus?.metric || kpiFocus || recordsStatus}`
                    : isPmLayout
                      ? `pm-${pmPackFocus?.key || 'all'}-${pmPackFocus?.metric || recordsStatus}`
                      : isP2pLayout
                        ? `p2p-${p2pPackFocus?.key || 'all'}-${p2pPackFocus?.metric || kpiFocus || recordsStatus}`
                        : itsmCompanyMode
                          ? `itsm-${entity}-${company}-${topIssueUsersFocus || 'all'}-${recordsRequester || 'all'}-${ticketIssueFocus?.key || 'all'}-${topIssueDrillMetric || kpiFocus || 'all'}-${recordsStatus}`
                          : 'records'
              }
              inventory={pmCardRows ?? solarCardRows ?? tableInventory}
              columns={
                itsmCompanyMode
                  ? ITSM_CEO_RECORD_COLUMNS
                  : travelMode
                    ? travelColumnsForPack(travelPackFocus?.key)
                    : isEmsLayout
                      ? EMS_DASH_COLUMNS
                      : isSolarLayout
                        ? SOLAR_DASH_COLUMNS
                        : isP2pLayout
                          ? P2P_DASH_COLUMNS
                          : leadMode
                            ? LEAD_DASH_COLUMNS
                            : isPmLayout
                              ? PM_DASH_COLUMNS
                              : recordsColumns
              }
              dataSource={recordsDataSource}
              entity={entity}
              company={company}
              department={department}
              status={recordsStatus}
              assigned={recordsRequester ? undefined : assignedFilterName}
              assignedId={recordsRequester ? undefined : assignedFilterId}
              requester={recordsRequester || undefined}
              ticketKind={
                itsmCompanyMode && (topIssueUsersFocus === 'sr' || topIssueUsersFocus === 'incident')
                  ? topIssueUsersFocus
                  : null
              }
              dateFrom={(pmCardRows || solarCardRows) ? undefined : (recurringMonthFocus?.from || resolvedDates.from || undefined)}
              dateTo={(pmCardRows || solarCardRows) ? undefined : (recurringMonthFocus?.to || resolvedDates.to || undefined)}
              todayKind={todayKind}
              itsmCompanyMode={itsmCompanyMode}
              travelMode={travelMode}
              pmMode={isPmLayout}
              travelPackKind={travelMode ? travelPackFocus?.key || null : null}
              travelSlaFocus={travelMode && travelPackFocus?.metric === 'sla_breached' ? 'breached' : null}
              itsmSlaFocus={
                itsmCompanyMode && (kpiFocus === 'sla_breached' || topIssueDrillMetric === 'sla_breached')
                  ? 'breached'
                  : null
              }
              emsSlaFocus={isEmsLayout && kpiFocus === 'sla_breached' ? 'breached' : null}
              emsMode={isEmsLayout}
              solarSlaFocus={isSolarLayout && kpiFocus === 'sla_breached' ? 'breached' : null}
              solarMode={isSolarLayout}
              p2pSlaFocus={isP2pLayout && kpiFocus === 'sla_breached' ? 'breached' : null}
              p2pMode={isP2pLayout}
              leadSlaFocus={leadMode && kpiFocus === 'sla_breached' ? 'breached' : null}
              leadMode={leadMode}
              leadWebsiteMode={leadMode}
              activityDates={recurringMonthFocus ? false : activityDates}
              filterAnimating={false}
              inventoryLoading={inventoryLoading}
              onColumnScopedRowsChange={itsmCompanyMode ? handleColumnScopedRows : undefined}
              occurrenceFocus={itsmCompanyMode ? ticketIssueFocus : null}
              onOccurrenceFocusChange={itsmCompanyMode ? setTicketIssueFocus : undefined}
            />
            </div>

            <DashboardCard
              id={MIS_USERS_REPORT_ID}
              embed
              className="mt-4"
              collapsible
              open={usersOpen}
              onToggle={() => setUsersOpen((prev) => !prev)}
              title={isP2pLayout ? 'MIS · P2P users (requesters / PO creators)' : 'MIS · Users'}
              right={
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <Users className="h-3.5 w-3.5" />
                  {displayedMisUsers.length}
                  <span className="ml-2 font-normal text-slate-400">v{DASHBOARD_VERSION}</span>
                </span>
              }
            >
              <div className="space-y-2.5 px-1 pb-3 lg:hidden">
                {pagedMisUsers.map((user, index) => {
                  const open = Number(user.open ?? user.pending ?? 0);
                  const closed = Number(user.closed ?? user.completed ?? 0);
                  const rejected = Number(user.rejected || 0);
                  const login = misUserLoginDisplay(user, formatWhen);
                  const rowKey = `${compactMisName(user.user_name) || user.user_id || user.user_name}-${index}`;
                  return (
                    <MisMobileRecordCard
                      key={rowKey}
                      title={formatMisUserName(user)}
                      subtitle={login.text === '-' ? 'Last sign-in —' : `Last sign-in ${login.text}`}
                      fields={[
                        { label: 'Open', value: open },
                        { label: 'Closed', value: closed },
                        { label: 'Rejected', value: rejected },
                        { label: 'Total', value: user.total || open + closed + rejected },
                        { label: 'Closure %', value: `${closureRatioPct(open, closed)}%` },
                      ]}
                    />
                  );
                })}
                {displayedMisUsers.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-400">
                    No assigned users with a sign-in and ticket count for this filter.
                  </p>
                ) : null}
                {hasMoreMisUsers ? (
                  <button
                    type="button"
                    onClick={() => setUserPage((p) => p + 1)}
                    className="inline-flex h-9 w-full items-center justify-center rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                  >
                    Show more users ({displayedMisUsers.length - pagedMisUsers.length} remaining)
                  </button>
                ) : null}
              </div>
              <div className="hidden overflow-x-auto px-1 lg:block">
                <table className="w-full text-sm">
                  <thead className={NE_TYPE.tableHead}>
                    <tr>
                      <th className="whitespace-nowrap px-5 py-3.5 text-left font-semibold">User</th>
                      <th className="whitespace-nowrap px-5 py-3.5 text-left font-semibold">Last sign-in</th>
                      <th className="whitespace-nowrap px-5 py-3.5 text-right font-semibold">Open</th>
                      <th className="whitespace-nowrap px-5 py-3.5 text-right font-semibold">Closed</th>
                      <th className="whitespace-nowrap px-5 py-3.5 text-right font-semibold">Rejected</th>
                      <th className="whitespace-nowrap px-5 py-3.5 text-right font-semibold">Total</th>
                      <th className="whitespace-nowrap px-5 py-3.5 text-right font-semibold">Closure %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedMisUsers.map((user, index) => {
                      const open = Number(user.open ?? user.pending ?? 0);
                      const closed = Number(user.closed ?? user.completed ?? 0);
                      const rejected = Number(user.rejected || 0);
                      const login = misUserLoginDisplay(user, formatWhen);
                      const rowKey = `${compactMisName(user.user_name) || user.user_id || user.user_name}-${index}`;
                      return (
                        <tr key={rowKey} className="border-t border-slate-200">
                          <td className="min-w-[12rem] max-w-[18rem] whitespace-normal break-words px-5 py-3.5 font-medium text-slate-900">{formatMisUserName(user)}</td>
                          <td className="px-5 py-3.5 text-sm tabular-nums text-slate-600">
                            {login.text === '-' ? (
                              <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">
                                {login.text}
                              </span>
                            ) : (
                              <span className={login.signedToday ? 'font-semibold text-[#287B5D]' : undefined}>
                                {login.text}
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right font-semibold tabular-nums text-[#A96A20]">{open}</td>
                          <td className="px-5 py-3.5 text-right font-semibold tabular-nums text-[#287B5D]">{closed}</td>
                          <td className="px-5 py-3.5 text-right font-semibold tabular-nums text-[#B24E66]">{rejected}</td>
                          <td className="px-5 py-3.5 text-right tabular-nums">{user.total || open + closed + rejected}</td>
                          <td className="px-5 py-3.5 text-right font-semibold tabular-nums text-slate-700">
                            {closureRatioPct(open, closed)}%
                          </td>
                        </tr>
                      );
                    })}
                    {displayedMisUsers.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-5 py-8 text-center text-sm text-slate-400">
                          No assigned users with a sign-in and ticket count for this filter.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              {hasMoreMisUsers ? (
                <div className="px-5 pb-4 pt-3">
                  <button
                    type="button"
                    onClick={() => setUserPage((p) => p + 1)}
                    className="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Show more users ({displayedMisUsers.length - pagedMisUsers.length} remaining)
                  </button>
                </div>
              ) : null}
            </DashboardCard>

            <AdoptionReportCard
              users={adoptionReportUsers}
              open={adoptionOpen}
              onToggle={() => setAdoptionOpen((prev) => !prev)}
              focus={adoptionFocus}
              onFocusChange={setAdoptionFocus}
              companyLabel={
                company !== 'all'
                  ? (companyOptions.find((o) => o.id === company)?.label || company)
                  : null
              }
            />
          </>
        )}
      </div>
    </div>
  );
}
