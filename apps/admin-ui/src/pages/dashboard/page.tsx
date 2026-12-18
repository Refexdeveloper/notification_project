import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  LayoutGrid,
  RefreshCw,
  Sparkles,
  Users,
} from 'lucide-react';
import Layout from '@/components/feature/Layout';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { isBackendApiMode } from '@/services/backendApi';
import {
  loadDashboard,
  readDashboardCache,
  readDashboardCacheSoft,
  isDashboardCacheFresh,
  refreshDashboardLive,
  type DashboardApplication,
} from '@/services/dashboardApi';
import ExecutiveDateFilterBar from '@/components/feature/ExecutiveDateFilterBar';
import DashboardLoadingOverlay from '@/components/feature/DashboardLoadingOverlay';
import {
  currentIstYear,
  istTodayYmd,
  resolveDateScope,
  type DatePresetId,
} from '@/lib/executiveDateFilters';
import {
  buildAppOpenPath,
  openResolvedHref,
  readEmbedFromSearch,
  resolveEmbedOpenUrl,
  withEmbedParams,
} from '@/lib/embedMode';
import EmbedDashboardHero from '@/components/feature/EmbedDashboardHero';
import EmbedKpiCard, { EMBED_ADOPTION_THEME, EMBED_EXEC_KPI_THEMES, NeP2pBackdrop, neKpiBalancedGridClass } from '@/components/feature/EmbedKpiCard';
import { neAppHeroTitle, resolveNeAppKind } from '@/lib/neKpiIcons';
import { NE_DASH_CLASS, NE_DASH_STACK_CLASS, NE_INK_SOFT, NE_TYPE } from '@/lib/neDashType';
import { displayDashCount, displayWhen } from '@/lib/dashboardEmpty';
import { buildRefexCompanyOptions, sortCompanyFilterOptions } from '@/lib/refexCompanies';
import { loadApplicationRecordInventory } from '@/services/appRecordsApi';
import type { AppRecordRow } from '@/services/appRecordsApi';
import { loadDashboardRosterUsers } from '@/services/appDashboardApi';
import {
  companyCountsFromRecords,
  countTodayActivity,
  ensureFilterOption,
  filterAppRecords,
  summarizeAppRecords,
} from '@/lib/appDashboardClientFilter';
import {
  dashboardAppKey,
  dashboardUserCardMetrics,
  usersForDashboardCompany,
  type DashboardRosterUser,
} from '@/lib/consolidatedDashboardFilter';

const CARD_BORDER = 'rgba(226, 232, 240, 0.9)';

const APP_CARD_ACCENTS = [
  { bg: '#EAF3FF', text: '#3977BE' },
  { bg: '#E8F7F1', text: '#287B5D' },
  { bg: '#FFF2E4', text: '#A96A20' },
  { bg: '#F0EDFF', text: '#5B4B9A' },
  { bg: '#EAF7FB', text: '#2A7A8C' },
] as const;

function formatWhen(value: string | null | undefined): string {
  return displayWhen(value);
}

function aggregateMetrics(apps: DashboardApplication[]) {
  return apps.reduce(
    (acc, app) => ({
      total_users: acc.total_users + app.metrics.total_users,
      sign_in_today: acc.sign_in_today + app.metrics.sign_in_today,
      open_tickets: acc.open_tickets + app.metrics.open_tickets,
      closed_tickets: acc.closed_tickets + app.metrics.closed_tickets,
      rejected: acc.rejected + (app.metrics.rejected || 0),
      opened_today: acc.opened_today + (app.metrics.opened_today || 0),
      closed_today: acc.closed_today + (app.metrics.closed_today || 0),
    }),
    { total_users: 0, sign_in_today: 0, open_tickets: 0, closed_tickets: 0, rejected: 0, opened_today: 0, closed_today: 0 },
  );
}

function appTotalItems(m: DashboardApplication['metrics']): number {
  if (m.total_items != null && m.total_items > 0) return m.total_items;
  return (m.open_tickets || 0) + (m.closed_tickets || 0) + (m.rejected || 0);
}

function SectionHeader({
  icon: Icon,
  title,
  accent,
}: {
  icon: typeof LayoutGrid;
  title: string;
  accent: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="h-8 w-1 rounded-full bg-[#B8D0F0]" />
      <div className="flex items-center gap-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EAF2FF] shadow-sm ring-1 ring-[#D0E0F5]">
          <Icon className="h-3.5 w-3.5 text-[#3977BE]" />
        </div>
        <span className={NE_TYPE.sectionTitle}>{title}</span>
      </div>
    </div>
  );
}

function DashboardCard({
  title,
  subtitle,
  icon: Icon,
  children,
  className = '',
  action,
}: {
  title: string;
  subtitle?: string;
  icon?: typeof BarChart3;
  children: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  return (
    <div
      className={`group flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-white shadow-[0_4px_20px_rgba(15,23,42,0.05)] ${className}`}
      style={{ borderColor: CARD_BORDER }}
    >
      <div className="relative shrink-0 border-b px-5 py-3.5" style={{ borderColor: CARD_BORDER }}>
        <div className="flex items-start gap-3">
          {Icon ? (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 ring-1 ring-slate-200/80">
              <Icon className="h-4 w-4 text-slate-600" />
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <p className={NE_TYPE.sectionTitle}>{title}</p>
            {subtitle ? <p className={`mt-0.5 ${NE_TYPE.pageSubtitle}`}>{subtitle}</p> : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      </div>
      <div className="min-h-[220px] flex-1 p-4">{children}</div>
    </div>
  );
}

type ConsolidatedKpiFocus =
  | 'total'
  | 'users'
  | 'sign_in_today'
  | 'adoption_today'
  | 'open'
  | 'closed'
  | 'opened_today'
  | 'closed_today';

function KpiCard({
  label,
  value,
  suffix,
  sub,
  hint,
  styleIndex = 0,
  shareOf,
  active = false,
  onClick,
  surface,
  themes,
}: {
  label: string;
  value: number;
  suffix?: string;
  sub?: string;
  hint?: string;
  styleIndex?: number;
  shareOf?: number;
  active?: boolean;
  onClick?: () => void;
  surface?: 'themed' | 'white';
  themes?: typeof EMBED_EXEC_KPI_THEMES;
}) {
  return (
    <EmbedKpiCard
      label={label}
      value={value}
      sub={sub}
      hint={hint}
      suffix={suffix}
      styleIndex={styleIndex}
      themes={themes || EMBED_EXEC_KPI_THEMES}
      appKind="consolidated"
      shareOf={shareOf}
      active={active}
      onClick={onClick}
      surface={surface}
    />
  );
}

const DASH_CARD_TITLES: Record<ConsolidatedKpiFocus, string> = {
  total: 'Total items',
  users: 'Total users',
  sign_in_today: 'Active / signed in today',
  adoption_today: 'Adoption today',
  open: 'Open items',
  closed: 'Closed items',
  opened_today: 'Opened today',
  closed_today: 'Closed today',
};

function dashCardDisplay(focus: ConsolidatedKpiFocus, totals: ReturnType<typeof aggregateMetrics>): string {
  if (focus === 'total') return displayDashCount(totals.open_tickets + totals.closed_tickets + totals.rejected);
  if (focus === 'users') return displayDashCount(totals.total_users);
  if (focus === 'sign_in_today') return displayDashCount(totals.sign_in_today);
  if (focus === 'adoption_today') {
    return `${totals.total_users ? Math.round((totals.sign_in_today / totals.total_users) * 100) : 0}%`;
  }
  if (focus === 'open') return displayDashCount(totals.open_tickets);
  if (focus === 'closed') return displayDashCount(totals.closed_tickets);
  if (focus === 'opened_today') return displayDashCount(totals.opened_today);
  return displayDashCount(totals.closed_today);
}

function appFocusRow(app: DashboardApplication, focus: ConsolidatedKpiFocus): { label: string; value: string } {
  const m = app.metrics;
  const labels = app.metric_labels;
  if (focus === 'total') return { label: 'Total items', value: displayDashCount(appTotalItems(m)) };
  if (focus === 'users') return { label: 'Total users', value: displayDashCount(m.total_users) };
  if (focus === 'sign_in_today') return { label: labels.sign_in_today || 'Signed in today', value: displayDashCount(m.sign_in_today) };
  if (focus === 'adoption_today') {
    const rate = m.total_users ? Math.round((m.sign_in_today / m.total_users) * 100) : 0;
    return { label: 'Adoption today', value: `${rate}%` };
  }
  if (focus === 'open') return { label: labels.open_tickets || 'Open items', value: displayDashCount(m.open_tickets) };
  if (focus === 'closed') return { label: labels.closed_tickets || 'Closed items', value: displayDashCount(m.closed_tickets) };
  if (focus === 'opened_today') return { label: 'Opened today', value: displayDashCount(m.opened_today) };
  return { label: 'Closed today', value: displayDashCount(m.closed_today) };
}

function AppDetailCard({
  app,
  accentIndex,
  onOpen,
  embed = false,
  focus = null,
}: {
  app: DashboardApplication;
  accentIndex: number;
  onOpen: () => void;
  embed?: boolean;
  focus?: ConsolidatedKpiFocus | null;
}) {
  const m = app.metrics;
  const labels = app.metric_labels;
  const accent = APP_CARD_ACCENTS[accentIndex % APP_CARD_ACCENTS.length];
  const rows = [
    { metric: 'Total items', value: displayDashCount(appTotalItems(m)) },
    { metric: labels.sign_in_today, value: displayDashCount(m.sign_in_today) },
    { metric: labels.sign_in_rate_overall, value: `${displayDashCount(m.sign_in_rate_overall)}%` },
    { metric: labels.sign_in_rate_today, value: `${displayDashCount(m.sign_in_rate_today)}%` },
    { metric: labels.open_tickets, value: displayDashCount(m.open_tickets) },
    { metric: 'Opened today', value: displayDashCount(m.opened_today) },
    { metric: labels.closed_tickets, value: displayDashCount(m.closed_tickets) },
    { metric: 'Closed today', value: displayDashCount(m.closed_today) },
  ];

  const subtitle = `${m.total_users} users · ${
    app.data_source === 'live' && app.fetched_at
      ? `Live ${formatWhen(app.fetched_at)}`
      : app.snapshot_at
        ? `Snapshot ${formatWhen(app.snapshot_at)}`
        : 'No timestamp'
  }${app.snapshot_stale ? ' · stale' : ''}`;

  const focused = focus ? appFocusRow(app, focus) : null;

  return (
    <DashboardCard
      title={app.application_name}
      subtitle={subtitle}
      action={
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex items-center gap-1 rounded-full bg-[#E9F1FF] px-2.5 py-1 text-xs font-semibold text-[#3977BE] ring-1 ring-[#D0E0F5] hover:bg-[#DCE8FA]"
        >
          Open
          <ArrowRight className="h-3 w-3" />
        </button>
      }
    >
      <div className="mb-4 h-1 w-full rounded-full" style={{ background: accent.bg }} />
      {focused ? (
        <div className="mb-3 rounded-xl px-3 py-3 ring-1 ring-[#D0E0F5]" style={{ background: accent.bg }}>
          <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: accent.text }}>{focused.label}</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">{focused.value}</p>
        </div>
      ) : null}
      <div className="space-y-2">
        {rows.map((row, index) => (
          <div
            key={row.metric}
            className="ne-list-row-lite flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-100"
            style={{ '--r': index } as CSSProperties}
          >
            <span className={`text-xs font-medium ${NE_INK_SOFT}`}>{row.metric}</span>
            <span className="text-sm font-bold tabular-nums text-slate-800">{row.value}</span>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-semibold shadow-[0_2px_8px_rgba(40,60,90,0.04)] ring-1 ring-[#D0E0F5] transition-shadow hover:shadow-md"
        style={{ background: accent.bg, color: accent.text }}
      >
        Open {app.application_name}
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </DashboardCard>
  );
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const embed = readEmbedFromSearch(searchParams);
  const backendMode = isBackendApiMode();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [applications, setApplications] = useState<DashboardApplication[]>(() => {
    const soft = readDashboardCacheSoft('production');
    return soft?.applications || [];
  });
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [refreshMode, setRefreshMode] = useState<'live' | 'snapshot' | null>(null);
  const [refreshWarnings, setRefreshWarnings] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [fullRefreshing, setFullRefreshing] = useState(false);
  const [selectedAppId, setSelectedAppId] = useState<string | 'all'>(() => {
    const fromUrl = searchParams.get('app');
    return fromUrl && fromUrl !== 'all' ? fromUrl : 'all';
  });
  const [period, setPeriod] = useState<DatePresetId>('fy');
  const [calendarYear, setCalendarYear] = useState(() => currentIstYear());
  const [calendarMonth, setCalendarMonth] = useState(() => {
    try {
      return Number(
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', month: 'numeric' }).format(new Date()),
      );
    } catch {
      return new Date().getMonth() + 1;
    }
  });
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [entity, setEntity] = useState('all');
  const [company, setCompany] = useState('all');
  const [filteredApplications, setFilteredApplications] = useState<DashboardApplication[] | null>(null);
  const [filterLoading, setFilterLoading] = useState(false);
  const [catalogRecords, setCatalogRecords] = useState<AppRecordRow[]>([]);
  const [catalogReady, setCatalogReady] = useState(false);
  const [rosterUsers, setRosterUsers] = useState<DashboardRosterUser[]>([]);
  const appsSectionRef = useRef<HTMLDivElement | null>(null);
  const dashCard = useMemo(() => {
    const raw = searchParams.get('card') || '';
    return raw in DASH_CARD_TITLES ? raw as ConsolidatedKpiFocus : null;
  }, [searchParams]);

  const openDashCard = useCallback((focus: ConsolidatedKpiFocus) => {
    setSearchParams(withEmbedParams(searchParams, { card: focus }));
  }, [searchParams, setSearchParams]);

  const closeDashCard = useCallback(() => {
    setSearchParams(withEmbedParams(searchParams, { card: null }));
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const fromUrl = searchParams.get('app');
    if (fromUrl && fromUrl !== 'all') setSelectedAppId(fromUrl);
  }, [searchParams]);

  const resolvedDates = useMemo(
    () => resolveDateScope({ period, calendarYear, calendarMonth, dateFrom, dateTo }),
    [period, calendarYear, calendarMonth, dateFrom, dateTo],
  );

  const applyDashboardData = useCallback((data: NonNullable<Awaited<ReturnType<typeof loadDashboard>>['data']>) => {
    setApplications(
      (data.applications || []).filter(
        (app) => !/vindview|lead tracker venwind/i.test(`${app.application_id || ''} ${app.application_name || ''}`),
      ),
    );
    setGeneratedAt(data.generated_at || null);
    setRefreshMode(data.refresh_mode || 'snapshot');
    setRefreshWarnings(data.warnings || []);
  }, []);

  const load = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
      setError('');
    } else if (isDashboardCacheFresh('production')) {
      // Fresh within 5 minutes — paint from cache and skip network entirely.
      const cached = readDashboardCache('production');
      if (cached) {
        applyDashboardData(cached);
        setLoading(false);
        setRefreshing(false);
        setError('');
        return;
      }
    }

    // Soft paint from any prior snapshot while a network fetch runs (only when stale/missing).
    const soft = readDashboardCacheSoft('production');
    if (soft) {
      applyDashboardData(soft);
      setLoading(false);
    } else if (!forceRefresh) {
      setLoading(true);
    }

    setError('');
    const result = await loadDashboard('production', {
      live: false,
      skipCache: Boolean(forceRefresh),
    });
    if (forceRefresh) {
      void refreshDashboardLive('production').catch(() => undefined);
    }

    if (!result.ok || !result.data) {
      if (!soft) {
        setError(result.error || 'Could not load dashboard');
        setApplications([]);
      } else if (result.error) {
        setRefreshWarnings((prev) => {
          const msg = `Could not refresh dashboard: ${result.error}`;
          return prev.includes(msg) ? prev : [...prev, msg];
        });
      }
    } else {
      applyDashboardData(result.data);
    }

    setLoading(false);
    setRefreshing(false);
  }, [applyDashboardData]);

  const fullRefresh = useCallback(async () => {
    setFullRefreshing(true);
    setError('');
    const result = await refreshDashboardLive('production', { live: true });
    if (result.ok && result.data) applyDashboardData(result.data);
    else if (result.error) setError(result.error);
    setFullRefreshing(false);
  }, [applyDashboardData]);

  useEffect(() => {
    void load(false);
  }, [load]);

  const periodNeedsRecords = period !== 'fy' && period !== 'all';
  const needsCatalog = entity !== 'all'
    || company !== 'all'
    || selectedAppId !== 'all'
    || periodNeedsRecords
    || Boolean(dateFrom || dateTo);

  useEffect(() => {
    // Snapshot KPIs land first. Full inventories are only for Entity / Company filters.
    if (!needsCatalog) {
      setCatalogRecords([]);
      setCatalogReady(false);
      setRosterUsers([]);
      return;
    }
    if (loading || !applications.length || !backendMode) return;
    let cancelled = false;
    if (company !== 'all') setCatalogReady(false);
    const catalogApps = selectedAppId === 'all'
      ? applications
      : applications.filter((app) => dashboardAppKey(app) === selectedAppId);
    void (async () => {
      const batchSize = 3;
      const rows: AppRecordRow[] = [];
      const users: DashboardRosterUser[] = [];
      for (let i = 0; i < catalogApps.length; i += batchSize) {
        if (cancelled) return;
        const batch = catalogApps.slice(i, i + batchSize);
        const part = await Promise.all(
          batch.map(async (app) => {
            const environment = app.environment as 'production' | 'development';
            try {
              const [inv, roster] = await Promise.all([
                loadApplicationRecordInventory({
                  applicationId: app.application_id,
                  environment,
                  skipCache: false,
                }),
                company === 'all'
                  ? Promise.resolve([])
                  : loadDashboardRosterUsers({ applicationId: app.application_id, environment }),
              ]);
              return {
                rows: (inv.ok ? inv.items : []).map((row) => ({
                  ...row,
                  application_id: app.application_id,
                })),
                users: roster.map((user) => ({ ...user, application_id: app.application_id })),
              };
            } catch {
              return { rows: [] as AppRecordRow[], users: [] as DashboardRosterUser[] };
            }
          }),
        );
        for (const item of part) {
          rows.push(...item.rows);
          users.push(...item.users);
        }
      }
      if (!cancelled) {
        setCatalogRecords(rows);
        setRosterUsers(users);
        setCatalogReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applications, backendMode, company, loading, needsCatalog, selectedAppId]);

  useEffect(() => {
    if (!applications.length) return;

    // Today with no entity/company: opened_today / closed_today on the overview payload.
    if (period === 'daily' && entity === 'all' && company === 'all') {
      setFilterLoading(false);
      setFilteredApplications(
        applications.map((app) => {
          const opened = Number(app.metrics.opened_today || 0);
          const closed = Number(app.metrics.closed_today || 0);
          return {
            ...app,
            metrics: {
              ...app.metrics,
              open_tickets: opened,
              closed_tickets: closed,
              total_items: opened + closed + Number(app.metrics.rejected || 0),
            },
          } satisfies DashboardApplication;
        }),
      );
      return;
    }

    // Default FY + all companies: keep the overview snapshot. Any other filter needs records.
    if (entity === 'all' && company === 'all' && !periodNeedsRecords && !dateFrom && !dateTo) {
      setFilteredApplications(null);
      setFilterLoading(false);
      return;
    }

    if (!catalogReady) {
      setFilterLoading(true);
      // Keep last filtered view if we have one; never leave the unfiltered
      // snapshot looking like the filter already applied.
      setFilteredApplications((prev) => prev ?? applications.map((app) => ({
        ...app,
        metrics: {
          ...app.metrics,
          open_tickets: 0,
          closed_tickets: 0,
          rejected: 0,
          total_items: 0,
          opened_today: 0,
          closed_today: 0,
          ...(company !== 'all' ? {
            total_users: 0,
            sign_in_today: 0,
            sign_in_rate_overall: 0,
            sign_in_rate_today: 0,
          } : {}),
        },
      })));
      return;
    }

    setFilterLoading(false);
    const scoped = applications.map((app) => {
      const isItsm = /itsm|service_management/i.test(app.application_id || app.application_name || '');
      const isTravel = /travel|expense_and_travel/i.test(app.application_id || app.application_name || '');
      const mine = catalogRecords.filter(
        (r) => String(r.application_id || '') === app.application_id,
      );
      const filtered = filterAppRecords(mine, {
        entity,
        company,
        dateFrom: resolvedDates.from,
        dateTo: resolvedDates.to,
        itsmCompanyMode: isItsm,
        travelMode: isTravel,
        activityDates: period === 'daily',
      });
      const sum = summarizeAppRecords(filtered);
      const today = countTodayActivity(filtered, istTodayYmd());
      const idle = sum.total === 0;
      const companyUsers = company === 'all'
        ? null
        : usersForDashboardCompany(
          rosterUsers.filter((user) => user.application_id === app.application_id),
          filtered,
          company,
          isItsm,
        );
      return {
        ...app,
        metrics: {
          ...app.metrics,
          open_tickets: sum.open,
          closed_tickets: sum.closed,
          rejected: sum.rejected,
          total_items: sum.total,
          opened_today: today.opened,
          closed_today: today.closed,
          ...(companyUsers ? dashboardUserCardMetrics(companyUsers, idle) : {}),
        },
      } satisfies DashboardApplication;
    });
    setFilteredApplications(scoped);
  }, [applications, catalogReady, catalogRecords, period, resolvedDates, entity, company, rosterUsers]);

  const companyOptions = useMemo(() => {
    const source = selectedAppId === 'all'
      ? catalogRecords
      : catalogRecords.filter((row) => {
        const app = applications.find((item) => item.application_id === row.application_id);
        return app ? dashboardAppKey(app) === selectedAppId : false;
      });
    const rows = companyCountsFromRecords(source, { entity: 'all' });
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.id] = r.count;
    return sortCompanyFilterOptions(ensureFilterOption(
      buildRefexCompanyOptions(counts, { includeAll: true, allLabel: 'All companies', entity: 'all' }),
      company,
    ));
  }, [applications, catalogRecords, company, selectedAppId]);

  const displayApplications = (filteredApplications ?? applications).filter(
    (app) => !/vindview|lead tracker venwind/i.test(`${app.application_id || ''} ${app.application_name || ''}`),
  );

  const applicationFilterOptions = useMemo(
    () => [
      { id: 'all', label: 'All apps' },
      ...displayApplications.map((a) => ({
        id: dashboardAppKey(a),
        label: a.application_name,
      })),
    ],
    [displayApplications],
  );

  const dashboardFilterBar = (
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
      company={company}
      onCompanyChange={setCompany}
      companyOptions={companyOptions}
      companyLabel="Company"
      application={selectedAppId}
      onApplicationChange={(id) => {
        const next = id === 'all' ? 'all' : id;
        setSelectedAppId(next);
        if (embed) {
          setSearchParams(withEmbedParams(searchParams, { app: next === 'all' ? null : next }), { replace: true });
        }
      }}
      applicationOptions={applicationFilterOptions}
      applicationLabel="Application"
      refreshing={refreshing || filterLoading}
      hideHints
      embedLayout
      onClearFilters={() => {
        setPeriod('fy');
        setSelectedAppId('all');
        setEntity('all');
        setCompany('all');
        setDateFrom('');
        setDateTo('');
        if (embed) {
          setSearchParams(withEmbedParams(searchParams, { app: null }), { replace: true });
        }
      }}
    />
  );

  const filteredApps = useMemo(() => {
    const list = selectedAppId === 'all'
      ? displayApplications
      : displayApplications.filter((a) => dashboardAppKey(a) === selectedAppId);
    if (!dashCard) return list;
    const metricOf = (app: DashboardApplication): number => {
      const m = app.metrics;
      if (dashCard === 'total') return appTotalItems(m);
      if (dashCard === 'users') return m.total_users || 0;
      if (dashCard === 'sign_in_today') return m.sign_in_today || 0;
      if (dashCard === 'adoption_today') return m.total_users ? m.sign_in_today / m.total_users : 0;
      if (dashCard === 'open') return m.open_tickets || 0;
      if (dashCard === 'closed') return m.closed_tickets || 0;
      if (dashCard === 'opened_today') return m.opened_today || 0;
      if (dashCard === 'closed_today') return m.closed_today || 0;
      return 0;
    };
    return [...list].sort((a, b) => metricOf(b) - metricOf(a));
  }, [displayApplications, selectedAppId, dashCard]);

  const totals = useMemo(() => aggregateMetrics(filteredApps), [filteredApps]);

  const embedAppTitle = useMemo(() => {
    if (!embed) return undefined;
    if (selectedAppId !== 'all') {
      const match = displayApplications.find((a) => `${a.environment}-${a.application_id}` === selectedAppId);
      return match?.application_name || 'Engagement overview';
    }
    return 'Engagement overview';
  }, [embed, selectedAppId, displayApplications]);

  if (!backendMode) {
    return (
      <Layout breadcrumbs={[{ label: 'Dashboard' }]} embed={embed} embedAppTitle={embedAppTitle}>
        <EmptyState
          variant="activity"
          title="Dashboard requires backend mode"
          description="Switch to PostgreSQL backend-api mode to view live engagement metrics."
          primaryLabel="Go to applications"
          onPrimary={() => navigate('/applications')}
        />
      </Layout>
    );
  }

  return (
    <Layout breadcrumbs={[{ label: 'Dashboard' }]} embed={embed} embedAppTitle={embedAppTitle}>
      <div className={`relative min-h-[240px] rounded-3xl border border-slate-100 bg-transparent shadow-none ne-scene-consolidated ${NE_DASH_CLASS}`}>
        <NeP2pBackdrop kind="consolidated" />
        <DashboardLoadingOverlay
          show={loading && applications.length === 0}
          mode="fixed"
          label="Loading dashboard…"
        />
        <div className={`relative z-[1] px-0 py-0 md:px-0 ${NE_DASH_STACK_CLASS}`}>

          <div className={NE_DASH_STACK_CLASS}>
              <EmbedDashboardHero
                headline={
                  selectedAppId === 'all'
                    ? neAppHeroTitle('consolidated')
                    : neAppHeroTitle(resolveNeAppKind(selectedAppId, embedAppTitle), embedAppTitle)
                }
                description="Here's your usage overview across applications"
                actions={
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void load(true)}
                      disabled={loading || refreshing || fullRefreshing}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                      {refreshing ? 'Updating…' : 'Refresh'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void fullRefresh()}
                      disabled={loading || refreshing || fullRefreshing}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${fullRefreshing ? 'animate-spin' : ''}`} />
                      {fullRefreshing ? 'Refreshing all…' : 'Full refresh'}
                    </Button>
                  </>
                }
                filters={dashboardFilterBar}
              />
          {error ? (
            <EmptyState
              variant="activity"
              title="Could not load dashboard"
              description={error}
              primaryLabel="Retry"
              onPrimary={() => void load()}
            />
          ) : loading && applications.length === 0 ? null : (

              <div className={NE_DASH_STACK_CLASS}>
                  {filterLoading ? (
                    <p className="text-sm font-medium text-slate-500">Applying filters…</p>
                  ) : null}
                  {dashCard ? (
                    <div className="flex items-end justify-between gap-3">
                      <div>
                        <button
                          type="button"
                          onClick={closeDashCard}
                          className="inline-flex items-center gap-1 text-sm font-semibold text-[#3977BE] hover:underline"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                          Dashboard
                        </button>
                        <h2 className={`mt-1 ${NE_TYPE.sectionTitle}`}>{DASH_CARD_TITLES[dashCard]}</h2>
                        <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{dashCardDisplay(dashCard, totals)}</p>
                      </div>
                    </div>
                  ) : (
                  <div className={`${neKpiBalancedGridClass(8)}${filterLoading ? ' opacity-60' : ''}`}>
                    <KpiCard
                      label="Total items"
                      value={totals.open_tickets + totals.closed_tickets + totals.rejected}
                      shareOf={totals.open_tickets + totals.closed_tickets + totals.rejected}
                      styleIndex={0}
                      onClick={() => openDashCard('total')}
                    />
                    <KpiCard
                      label="Total users"
                      value={totals.total_users}
                      styleIndex={1}
                      onClick={() => openDashCard('users')}
                    />
                    <KpiCard
                      label="Active / signed in today"
                      value={totals.sign_in_today}
                      styleIndex={2}
                      onClick={() => openDashCard('sign_in_today')}
                    />
                    <EmbedKpiCard
                      label="Adoption today"
                      value={
                        totals.total_users
                          ? Math.round((totals.sign_in_today / totals.total_users) * 100)
                          : 0
                      }
                      suffix="%"
                      sub="Signed in today ÷ total users"
                      themes={[EMBED_ADOPTION_THEME]}
                      styleIndex={0}
                      surface="white"
                      onClick={() => openDashCard('adoption_today')}
                    />
                    <KpiCard
                      label="Open items"
                      value={totals.open_tickets}
                      shareOf={totals.open_tickets + totals.closed_tickets + totals.rejected}
                      styleIndex={2}
                      onClick={() => openDashCard('open')}
                    />
                    <KpiCard
                      label="Closed items"
                      value={totals.closed_tickets}
                      shareOf={totals.open_tickets + totals.closed_tickets + totals.rejected}
                      styleIndex={3}
                      onClick={() => openDashCard('closed')}
                    />
                    <KpiCard
                      label="Opened today"
                      value={totals.opened_today}
                      styleIndex={0}
                      onClick={() => openDashCard('opened_today')}
                    />
                    <KpiCard
                      label="Closed today"
                      value={totals.closed_today}
                      styleIndex={2}
                      onClick={() => openDashCard('closed_today')}
                    />
                  </div>
                  )}

                <div ref={appsSectionRef} id="ne-consolidated-apps">
                <SectionHeader icon={LayoutGrid} title={dashCard ? 'By application' : 'Application detail'} accent="from-blue-500 to-indigo-600" />

                <div
                  className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
                  style={{ contentVisibility: 'auto', containIntrinsicSize: '0 400px' }}
                >
                  {filteredApps.length === 0 ? (
                    <div
                      className="col-span-full rounded-2xl border bg-white p-10 text-center text-sm text-slate-500 shadow-sm"
                      style={{ borderColor: CARD_BORDER }}
                    >
                      No registered applications yet.
                    </div>
                  ) : (
                    filteredApps.map((app, index) => (
                      <AppDetailCard
                        key={`${app.environment}-${app.application_id}`}
                        app={app}
                        accentIndex={index}
                        embed={embed}
                        focus={dashCard}
                        onOpen={() => {
                          const stored = resolveEmbedOpenUrl({
                            embed,
                            applicationId: app.application_id,
                            applicationName: app.application_name,
                            storedUrl: app.embed_url,
                          });
                          if (stored) {
                            openResolvedHref(stored, navigate);
                            return;
                          }
                          navigate(
                            buildAppOpenPath({
                              environment: app.environment,
                              applicationId: app.application_id,
                              tab: 'dashboard',
                              embed,
                              fromSearch: searchParams,
                            }),
                          );
                        }}
                      />
                    ))
                  )}
                </div>
                </div>
              </div>
          )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
