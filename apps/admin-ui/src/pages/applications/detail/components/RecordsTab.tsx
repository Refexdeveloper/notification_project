import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Layers,
  LayoutDashboard,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import EmbedKpiCard, { NE_KPI_GRID_CLASS } from '@/components/feature/EmbedKpiCard';
import type { KissflowApplication } from '@/mocks/applications';
import { resolveBackendApplicationId } from '@/services/applicationsApi';
import { isBackendApiMode } from '@/services/backendApi';
import {
  loadApplicationRecordInventory,
  type AppRecordsResponse,
} from '@/services/appRecordsApi';
import { buildEntityBucketOptions, buildRefexCompanyOptions, sortCompanyFilterOptions } from '@/lib/refexCompanies';
import {
  assignedRecordLabel,
  companyCountsFromRecords,
  departmentCountsFromRecords,
  ensureFilterOption,
  entityCountsFromRecords,
  filterAppRecords,
  stampRecordsWithAssigneeCompany,
  summarizeAppRecords,
} from '@/lib/appDashboardClientFilter';
import DashboardLoadingOverlay from '@/components/feature/DashboardLoadingOverlay';
import { MisMobileRecordCard } from '@/components/feature/MisMobileCards';
import MisPersonInitialsCell from '@/components/feature/MisPersonInitialsCell';
import ExecutiveDateFilterBar from '@/components/feature/ExecutiveDateFilterBar';
import { NE_DASH_CLASS, NE_TYPE } from '@/lib/neDashType';
import {
  currentIstYear,
  resolveDateScope,
  type DatePresetId,
} from '@/lib/executiveDateFilters';
import { displayDashText, displayPersonCell, displayWhen, formatInr } from '@/lib/dashboardEmpty';
import { personLabelMatches, uniquePersonLabels } from '@/lib/personName';
import {
  ITSM_CEO_RECORD_COLUMNS,
  itsmClosedAtDisplay,
  itsmIssueOccurrenceKey,
  itsmRecordCellText,
  itsmReopenedStamp,
  itsmPostAssignmentDisplay,
  itsmSlaDisplay,
  stampItsmOccurrenceCounts,
} from '@/lib/itsmRecordDisplay';
import { EMS_DASH_COLUMNS, EMS_SLA_FILTER_OPTIONS, emsSlaDisplay, emsSlaFilterMatches } from '@/lib/emsRecordDisplay';
import {
  PM_DASH_COLUMNS,
  PM_SLA_FILTER_OPTIONS,
  pmSlaDisplay,
  pmSlaFilterMatches,
} from '@/lib/pmSla';
import {
  isTravelDeadlineSlaProcess,
  TRAVEL_DASH_COLUMNS,
  TRAVEL_DEADLINE_SLA_FILTER_OPTIONS,
  travelDeadlineSlaDisplay,
  travelSlaFilterMatches,
} from '@/lib/travelRecordDisplay';
import {
  TRAVEL_AIR_SLA_FILTER_OPTIONS,
  travelAirSlaDisplay,
  travelAirSlaTone,
} from '@/lib/travelAirSla';
import { resolveNeAppKind } from '@/lib/neKpiIcons';
import { duration, easeOutSoft } from '@/lib/motion';
import EmbedDashboardHero from '@/components/feature/EmbedDashboardHero';
import { buildEmbedDashboardPath, readEmbedReturnUrl } from '@/lib/embedMode';
import {
  RecordsColumnDateFilter,
  RecordsColumnHeaderFilter,
  isDateRecordColumn,
} from '@/components/feature/RecordsColumnHeaderFilter';

type Props = {
  app: KissflowApplication;
  embed?: boolean;
};

const STATUS_PILLS = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'closed', label: 'Closed' },
  { id: 'rejected', label: 'Rejected' },
] as const;

function formatWhen(value: string | null | undefined): string {
  return displayWhen(value);
}

function statusTone(status: string): string {
  const s = String(status || '').toLowerCase();
  if (s === 'open') return 'bg-[#FFF3DF] text-[#A96A20] ring-[#F5E0C0]';
  if (s === 'closed') return 'bg-[#E8F7F0] text-[#287B5D] ring-[#CDEBD9]';
  if (s === 'rejected') return 'bg-[#FCECEF] text-[#B24E66] ring-[#F0D4DB]';
  return 'bg-slate-50 text-slate-600 ring-slate-200';
}


export default function RecordsTab({ app, embed = false }: Props) {
  const navigate = useNavigate();
  const backendAppId = resolveBackendApplicationId(app);
  const itsmCompanyMode = /itsm|service_management/i.test(String(app.appId || app.id || backendAppId || ''));
  const travelMode = /travel|expense_and_travel/i.test(String(app.appId || app.id || backendAppId || ''));
  const pmMode = /project_management|project_tracker/i.test(String(app.appId || app.id || backendAppId || ''));
  const emsMode = !travelMode && resolveNeAppKind(backendAppId, app.displayName || app.name) === 'expense';
  const { id: routeAppId } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const embedReturnTo = readEmbedReturnUrl(searchParams);
  const [data, setData] = useState<AppRecordsResponse | null>(null);
  const [inventory, setInventory] = useState<AppRecordsResponse['items']>([]);
  const [recordColumns, setRecordColumns] = useState<AppRecordsResponse['columns']>([]);
  const [inventoryReady, setInventoryReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [status, setStatus] = useState<string>('all');
  const [entity, setEntity] = useState('all');
  const [company, setCompany] = useState('all');
  const [department, setDepartment] = useState('all');
  const [assigned, setAssigned] = useState('');
  const [requester, setRequester] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);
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
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [dateColumnFilters, setDateColumnFilters] = useState<Record<string, { from: string; to: string }>>({});
  const [occurrenceFocusKey, setOccurrenceFocusKey] = useState<string | null>(null);
  const [occurrenceFocusLabel, setOccurrenceFocusLabel] = useState('');
  const pageSize = 100;

  const resolvedDates = useMemo(
    () => resolveDateScope({ period, calendarYear, calendarMonth, dateFrom, dateTo }),
    [period, calendarYear, calendarMonth, dateFrom, dateTo],
  );

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 280);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(0);
  }, [status, entity, company, department, assigned, requester, debouncedSearch, period, resolvedDates.from, resolvedDates.to, app.id, columnFilters, dateColumnFilters, occurrenceFocusKey]);

  useEffect(() => {
    setOccurrenceFocusKey(null);
    setOccurrenceFocusLabel('');
  }, [status, entity, company, department, assigned, requester, period, resolvedDates.from, resolvedDates.to, app.id]);

  useEffect(() => {
    if (!isBackendApiMode()) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    // Stale-while-revalidate: show client cache immediately; never wait on live Kissflow.
    loadApplicationRecordInventory({
      applicationId: backendAppId,
      environment: app.environment,
      skipCache: false,
      preferStale: true,
      revalidate: true,
      forceLive: false,
      onRevalidated: (next) => {
        if (cancelled) return;
        setInventory(next.items);
        setRecordColumns(next.columns);
        setInventoryReady(true);
        setLoading(false);
        setRefreshing(false);
      },
    }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setError(result.error || 'Failed to load records');
        if (!inventoryReady) {
          setInventory([]);
          setRecordColumns([]);
        }
      } else {
        setInventory(result.items);
        setRecordColumns(result.columns);
        setInventoryReady(true);
      }
      setLoading(false);
      setRefreshing(false);
    });
    return () => {
      cancelled = true;
    };
    // inventoryReady intentionally omitted — only used to avoid clearing a warm table on error.
  }, [backendAppId, app.environment, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const stampedInventory = useMemo(
    () => stampRecordsWithAssigneeCompany(inventory, [], { itsmCompanyMode }),
    [inventory, itsmCompanyMode],
  );

  const filteredRows = useMemo(() => {
    if (!inventoryReady) return [];
    const scoped = filterAppRecords(stampedInventory, {
      entity,
      company,
      department: (emsMode || travelMode || pmMode) ? department : undefined,
      status,
      assigned: assigned || undefined,
      dateFrom: resolvedDates.from,
      dateTo: resolvedDates.to,
      itsmCompanyMode,
      travelMode,
      activityDates: period === 'daily',
    });
    // Count Category+Sub Category frequency in the date/entity scope (before column filters).
    const withOccurrences = itsmCompanyMode ? stampItsmOccurrenceCounts(scoped) : scoped;
    const rows = withOccurrences.filter((row) => {
      if (!debouncedSearch) return true;
      const q = debouncedSearch.toLowerCase();
      const hay = [
        row.request_id,
        row.subject,
        row.assigned_to,
        row.requested_by,
        row.entity,
        row.website,
        row.website_name,
        row.status,
        row.category,
        row.sub_category,
      ]
        .map((v) => String(v || '').toLowerCase())
        .join(' ');
      return hay.includes(q);
    }).filter((row) => {
      if (!requester) return true;
      return personLabelMatches(row.requested_by, requester);
    }).filter((row) => {
      const valueOk = Object.entries(columnFilters).every(([colId, wanted]) => {
        if (!wanted || wanted === 'all') return true;
        if (travelMode && colId === 'sla') {
          return travelSlaFilterMatches(row, wanted);
        }
        if (emsMode && colId === 'sla') {
          return emsSlaFilterMatches(row, wanted);
        }
        if (pmMode && colId === 'sla') {
          return pmSlaFilterMatches(row, wanted);
        }
        const raw = itsmCompanyMode
          ? itsmRecordCellText(row, colId)
          : colId === 'assigned_to'
            ? assignedRecordLabel(row, { itsmCompanyMode })
            : String((row as Record<string, unknown>)[colId] ?? '');
        return String(raw).trim() === wanted;
      });
      if (!valueOk) return false;
      return Object.entries(dateColumnFilters).every(([colId, range]) => {
        if (!range.from && !range.to) return true;
        const rawDate = itsmCompanyMode && colId === 'closed_at'
          ? itsmClosedAtDisplay(row)
          : String((row as Record<string, unknown>)[colId] || '');
        const key = rawDate.slice(0, 10);
        if (!key) return false;
        if (range.from && key < range.from) return false;
        if (range.to && key > range.to) return false;
        return true;
      });
    }).filter((row) => {
      if (!itsmCompanyMode || !occurrenceFocusKey) return true;
      return itsmIssueOccurrenceKey(row) === occurrenceFocusKey;
    });
    if (!itsmCompanyMode) return rows;
    return [...rows].sort((a, b) => {
      const right = new Date(String(b.created_at || 0)).getTime() || 0;
      const left = new Date(String(a.created_at || 0)).getTime() || 0;
      if (right !== left) return right - left;
      return String(b.request_id || '').localeCompare(String(a.request_id || ''));
    });
  }, [
    stampedInventory,
    inventoryReady,
    entity,
    company,
    department,
    emsMode,
    pmMode,
    status,
    assigned,
    requester,
    debouncedSearch,
    resolvedDates.from,
    resolvedDates.to,
    app.appId,
    app.id,
    backendAppId,
    itsmCompanyMode,
    travelMode,
    columnFilters,
    dateColumnFilters,
    occurrenceFocusKey,
    period,
  ]);

  useEffect(() => {
    if (!inventoryReady) return;
    const pageRows = filteredRows.slice(page * pageSize, page * pageSize + pageSize);
    const summary = summarizeAppRecords(filteredRows);
    setData({
      application_id: backendAppId,
      environment: String(app.environment),
      data_source: 'client_inventory',
      total: filteredRows.length,
      limit: pageSize,
      offset: page * pageSize,
      columns: itsmCompanyMode
        ? ITSM_CEO_RECORD_COLUMNS
        : emsMode
          ? EMS_DASH_COLUMNS
          : travelMode
            ? TRAVEL_DASH_COLUMNS
            : pmMode
              ? PM_DASH_COLUMNS
            : recordColumns,
      items: pageRows,
      summary,
      inventory_summary: summary,
    });
  }, [filteredRows, page, pageSize, recordColumns, inventoryReady, backendAppId, app.environment, emsMode, travelMode, pmMode, itsmCompanyMode]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setRefreshKey((k) => k + 1);
  }, []);

  const totalPages = useMemo(() => {
    const total = filteredRows.length;
    return Math.max(1, Math.ceil(total / pageSize));
  }, [filteredRows.length, pageSize]);

  const entityOptions = useMemo(() => {
    // Same Entity filter on every app Records tab: Refex / Extrovis / Venwind.
    const rows = entityCountsFromRecords(stampedInventory, { itsmCompanyMode });
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.id] = r.count;
    return ensureFilterOption(
      buildEntityBucketOptions(counts, { mode: 'all_buckets', allLabel: 'All entities' }),
      entity,
    );
  }, [entity, stampedInventory, itsmCompanyMode]);

  const companyOptions = useMemo(() => {
    // Same Company catalog on every app, scoped by Entity.
    const companyEntity = entity === 'refex' || entity === 'extrovis' || entity === 'venwind'
      ? entity
      : 'all';
    const rows = companyCountsFromRecords(stampedInventory, { itsmCompanyMode, entity: companyEntity });
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.id] = r.count;
    return sortCompanyFilterOptions(ensureFilterOption(
      buildRefexCompanyOptions(counts, { allLabel: 'All companies', entity: companyEntity }),
      company,
    ));
  }, [company, entity, stampedInventory, itsmCompanyMode]);

  const departmentOptions = useMemo(() => {
    // IT Help Desk: no Department filter.
    if (itsmCompanyMode || (!emsMode && !travelMode && !pmMode)) {
      return [] as Array<{ id: string; label: string }>;
    }
    // Travel: distinct Department values from ticket records.
    if (travelMode) {
      const rows = departmentCountsFromRecords(stampedInventory);
      return ensureFilterOption(
        [{ id: 'all', label: 'All departments' }, ...rows.map((r) => ({ id: r.id, label: r.label, count: r.count }))],
        department,
      );
    }
    const scoped = filterAppRecords(stampedInventory, {
      entity,
      company,
      itsmCompanyMode,
      travelMode,
    });
    const rows = departmentCountsFromRecords(scoped);
    if (!rows.length) return [] as Array<{ id: string; label: string }>;
    return ensureFilterOption(
      [{ id: 'all', label: 'All departments' }, ...rows.map((r) => ({ id: r.id, label: r.label }))],
      department,
    );
  }, [company, department, emsMode, entity, itsmCompanyMode, pmMode, stampedInventory, travelMode]);

  const assigneeOptions = useMemo(
    () => uniquePersonLabels(stampedInventory.map((row) => row.assigned_to)),
    [stampedInventory],
  );
  const requesterOptions = useMemo(
    () => uniquePersonLabels(stampedInventory.map((row) => row.requested_by)),
    [stampedInventory],
  );
  // Same Entity + Company on every app Records tab.
  const showEntity = true;
  const showCompany = true;
  const showDepartment = !itsmCompanyMode && departmentOptions.length > 0;
  const showAssigned = assigneeOptions.length > 0;
  const showRequester = requesterOptions.length > 0;

  const summary = data?.summary || {
    total: Number(data?.total || 0),
    open: 0,
    closed: 0,
    rejected: 0,
  };

  const defaultPeriod: DatePresetId = 'fy';
  const filtersActive =
    status !== 'all'
    || entity !== 'all'
    || company !== 'all'
    || department !== 'all'
    || assigned
    || requester
    || search.trim()
    || period !== defaultPeriod
    || Boolean(occurrenceFocusKey)
    || Object.values(columnFilters).some((v) => v && v !== 'all')
    || Object.values(dateColumnFilters).some((range) => range.from || range.to);

  const clearHeroFilters = () => {
    setEntity('all');
    setCompany('all');
    setDepartment('all');
    setPeriod(defaultPeriod);
    setDateFrom('');
    setDateTo('');
    setColumnFilters({});
    setDateColumnFilters({});
    setOccurrenceFocusKey(null);
    setOccurrenceFocusLabel('');
    setPage(0);
  };

  const clearFilters = () => {
    setStatus('all');
    setEntity('all');
    setCompany('all');
    setDepartment('all');
    setAssigned('');
    setRequester('');
    setSearch('');
    setDebouncedSearch('');
    setOccurrenceFocusKey(null);
    setOccurrenceFocusLabel('');
    setPeriod(defaultPeriod);
    setDateFrom('');
    setDateTo('');
    setColumnFilters({});
    setDateColumnFilters({});
    setPage(0);
  };

  const columns = itsmCompanyMode
    ? ITSM_CEO_RECORD_COLUMNS
    : data?.columns?.length
    ? data.columns
    : [
        { id: 'request_id', label: 'Request ID' },
        { id: 'subject', label: 'Subject' },
        { id: 'assigned_to', label: 'Assigned to' },
        { id: 'requested_by', label: 'Requested by' },
        { id: 'status', label: 'Status' },
        { id: 'entity', label: 'Entity' },
        { id: 'company_name', label: 'Company name' },
        { id: 'created_at', label: 'Created' },
      ];

  const handleEntityChange = (next: string) => {
    setEntity(next);
    setCompany('all');
    setDepartment('all');
    setPage(0);
  };

  const handleCompanyChange = (next: string) => {
    setCompany(next);
    setDepartment('all');
  };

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
      onEntityChange={showEntity ? handleEntityChange : undefined}
      entityOptions={showEntity ? entityOptions : undefined}
      entityLabel="Entity"
      company={company}
      onCompanyChange={showCompany ? handleCompanyChange : undefined}
      companyOptions={showCompany ? companyOptions : undefined}
      companyLabel="Company"
      department={department}
      onDepartmentChange={showDepartment ? setDepartment : undefined}
      departmentOptions={showDepartment ? departmentOptions : undefined}
      refreshing={loading && Boolean(data)}
      embedLayout
      hideHints
      onClearFilters={clearHeroFilters}
    />
  );

  const embedHeroActions = embed ? (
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
        onClick={() => refresh()}
        disabled={loading || refreshing}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#D0E0F5] bg-white px-3 text-xs font-semibold text-[#3977BE] hover:bg-[#F8FBFF] disabled:opacity-60"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        Refresh records
      </button>
    </>
  ) : null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: duration.fast, ease: easeOutSoft }}
      className={`relative ${embed ? 'space-y-4' : 'space-y-3'} ${NE_DASH_CLASS}`}
    >
      <DashboardLoadingOverlay
        show={loading && !inventoryReady}
        mode="absolute"
        label="Loading records…"
      />

      <EmbedDashboardHero
        actions={
          embed ? (
            embedHeroActions
          ) : (
            <button
              type="button"
              onClick={() => refresh()}
              disabled={loading || refreshing}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#D0E0F5] bg-white px-3 text-xs font-semibold text-[#3977BE] hover:bg-[#F8FBFF] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh records
            </button>
          )
        }
        filters={filterBar}
      />

      <div className={NE_KPI_GRID_CLASS}>
        <EmbedKpiCard
          label="Total"
          value={Number(summary.total || 0)}
          icon={Layers}
          styleIndex={0}
        />
        <EmbedKpiCard
          label="Open"
          value={Number(summary.open || 0)}
          icon={AlertCircle}
          styleIndex={1}
        />
        <EmbedKpiCard
          label="Closed"
          value={Number(summary.closed || 0)}
          icon={CheckCircle2}
          styleIndex={2}
        />
        <EmbedKpiCard
          label="Rejected"
          value={Number(summary.rejected || 0)}
          icon={XCircle}
          styleIndex={3}
        />
      </div>

      {/* Row filters — search, status, assignee */}
      <div
        className={`flex flex-wrap items-center gap-2 rounded-2xl border bg-white p-2.5 shadow-sm ${
          embed ? 'rounded-xl border-slate-100 shadow-[0_4px_18px_rgba(112,144,176,0.08)]' : 'border-slate-200'
        }`}
      >
        <div className="relative min-w-[160px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/80 pl-8 pr-2 text-sm outline-none focus:border-blue-300 focus:bg-white"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-0.5">
          {STATUS_PILLS.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatus(pill.id)}
              className={`h-7 rounded-md px-2.5 text-[11px] font-semibold transition ${
                status === pill.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
        {showAssigned ? (
          <select
            className="h-8 min-w-[12rem] max-w-[18rem] rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium"
            value={assigned}
            onChange={(e) => setAssigned(e.target.value)}
          >
            <option value="">Assigned: anyone</option>
            {assigneeOptions.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        ) : null}
        {showRequester ? (
          <select
            className="h-8 min-w-[12rem] max-w-[18rem] rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium"
            value={requester}
            onChange={(e) => setRequester(e.target.value)}
          >
            <option value="">Requester: anyone</option>
            {requesterOptions.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        ) : null}
        {filtersActive ? (
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-700"
          >
            <X className="h-3.5 w-3.5" />
            Clear filters
          </button>
        ) : null}
        <span className={`ml-auto text-xs font-semibold tabular-nums text-slate-600 ${embed ? 'hidden' : ''}`}>
          {Number(summary.total || 0).toLocaleString('en-IN')} records
          {data?.data_source === 'live_cache' ? ' · live' : ''}
        </span>
      </div>

      {error ? (
        <div className="flex gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>{error}</div>
        </div>
      ) : null}

      <div
        className={`relative min-h-[220px] overflow-x-auto ${
          embed
            ? 'rounded-xl border border-slate-100 bg-white p-5 shadow-[0_4px_18px_rgba(112,144,176,0.12)]'
            : 'rounded-2xl border border-slate-200 bg-white shadow-sm'
        }`}
      >
        {embed ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className={NE_TYPE.sectionTitle}>Records</h3>
              {occurrenceFocusKey ? (
                <button
                  type="button"
                  onClick={() => {
                    setOccurrenceFocusKey(null);
                    setOccurrenceFocusLabel('');
                    setPage(0);
                  }}
                  className="inline-flex max-w-full items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-800"
                  title="Clear Times occurred drill-down"
                >
                  <span className="truncate">Times occurred · {occurrenceFocusLabel || 'issue type'}</span>
                  <X className="h-3 w-3 shrink-0" aria-hidden />
                </button>
              ) : null}
            </div>
            <span className="text-xs font-semibold tabular-nums text-slate-500">
              {Number(summary.total || 0).toLocaleString('en-IN')} rows
              {data?.data_source === 'live_cache' ? ' · live' : ''}
            </span>
          </div>
        ) : null}
        {!loading && !refreshing && !data?.items?.length ? (
          <div className={`text-center text-sm text-slate-500 ${embed ? 'py-10' : 'p-12'}`}>
            No records match these filters.
          </div>
        ) : data?.items?.length ? (
          <>
            <div className="space-y-2.5 lg:hidden">
              {data.items.map((row) => {
                const titleCol = columns.find((c) => c.id === 'subject') || columns[0];
                const idCol = columns.find((c) => c.id === 'request_id');
                const statusCol = columns.find((c) => c.id === 'status');
                const previewIds = itsmCompanyMode
                  ? new Set(['requested_by', 'company_name', 'assigned_to', 'form_status', 'source', 'ticket_type', 'created_at', 'closed_at'])
                  : new Set(['assigned_to', 'entity', 'company_name', 'website', 'created_at']);
                const personCols = new Set(['assigned_to', 'closed_by']);
                const fieldValue = (col: (typeof columns)[number]) => {
                  if (itsmCompanyMode) {
                    if (col.id === 'closed_at') return formatWhen(itsmClosedAtDisplay(row));
                    if (col.id === 'created_at' || col.id === 'reopened_at') {
                      return formatWhen(String((row as Record<string, unknown>)[col.id] || ''));
                    }
                    if (col.id === 'sla') return itsmSlaDisplay(row).primary;
                    return displayDashText(itsmRecordCellText(row, col.id), '—');
                  }
                  const raw = (row as Record<string, unknown>)[col.id];
                  if (col.id === 'request_id') return displayDashText(raw, '—');
                  if (col.id === 'status') return displayDashText(raw || row.status_raw, '—');
                  if (col.id === 'created_at') return formatWhen(String(raw || ''));
                  if (col.id === 'policy_deviation_cost') {
                    if (raw == null || raw === '') return '—';
                    const n = typeof raw === 'number' ? raw : Number(raw);
                    return Number.isFinite(n) ? formatInr(n) : '—';
                  }
                  if (col.id === 'amount') {
                    return formatInr(typeof raw === 'number' ? raw : Number(raw));
                  }
                  if (col.id === 'assigned_to') return assignedRecordLabel(row, { itsmCompanyMode });
                  if (col.id === 'sla' && travelMode) {
                    return isTravelDeadlineSlaProcess(row.process_id)
                      ? (travelDeadlineSlaDisplay(row).primary || '—')
                      : travelAirSlaDisplay(row).primary;
                  }
                  if (col.id === 'sla' && emsMode) return emsSlaDisplay(row).primary || '—';
                  if (col.id === 'sla' && pmMode) return pmSlaDisplay(row).primary || '—';
                  return displayPersonCell(raw);
                };
                const displayField = (col: (typeof columns)[number]) => {
                  const text = fieldValue(col);
                  if (itsmCompanyMode && personCols.has(col.id)) {
                    return <MisPersonInitialsCell name={text === '—' ? '' : String(text)} />;
                  }
                  return text;
                };
                return (
                  <MisMobileRecordCard
                    key={row.id}
                    title={titleCol ? fieldValue(titleCol) : '—'}
                    subtitle={idCol ? fieldValue(idCol) : undefined}
                    badge={statusCol ? (
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ring-1 ${statusTone(String(row.status || ''))}`}>
                        {fieldValue(statusCol)}
                      </span>
                    ) : undefined}
                    fields={columns.filter((c) => previewIds.has(c.id)).map((c) => ({ label: c.label, value: displayField(c) }))}
                    extraFields={columns
                      .filter((c) => !previewIds.has(c.id) && c.id !== titleCol?.id && c.id !== idCol?.id && c.id !== statusCol?.id)
                      .map((c) => ({ label: c.label, value: displayField(c) }))}
                  />
                );
              })}
            </div>
            <div className={`hidden overflow-x-auto lg:block ${embed ? '-mx-5 -mb-5' : ''}`}>
              <table className="w-full min-w-[780px] text-sm sm:min-w-[980px]">
                <thead className={NE_TYPE.tableHead}>
                  <tr className="border-b border-slate-200">
                    {columns.map((col) => (
                      <th
                        key={col.id}
                        className={`${NE_TYPE.tableHeadCell} font-semibold ${
                          col.id === 'request_id' ? 'min-w-[7.5rem]' : ''
                        }`}
                      >
                        {isDateRecordColumn(col.id) ? (
                          <RecordsColumnDateFilter
                            label={col.label}
                            from={dateColumnFilters[col.id]?.from || ''}
                            to={dateColumnFilters[col.id]?.to || ''}
                            onFromChange={(next) => {
                              setPage(0);
                              setDateColumnFilters((prev) => ({
                                ...prev,
                                [col.id]: { from: next, to: prev[col.id]?.to || '' },
                              }));
                            }}
                            onToChange={(next) => {
                              setPage(0);
                              setDateColumnFilters((prev) => ({
                                ...prev,
                                [col.id]: { from: prev[col.id]?.from || '', to: next },
                              }));
                            }}
                            onClear={() => {
                              setPage(0);
                              setDateColumnFilters((prev) => {
                                const next = { ...prev };
                                delete next[col.id];
                                return next;
                              });
                            }}
                          />
                        ) : (
                          <RecordsColumnHeaderFilter
                            label={col.label}
                            value={columnFilters[col.id] || ''}
                            options={
                              travelMode && col.id === 'sla'
                                ? [...new Set([...TRAVEL_AIR_SLA_FILTER_OPTIONS, ...TRAVEL_DEADLINE_SLA_FILTER_OPTIONS])]
                                : emsMode && col.id === 'sla'
                                  ? [...EMS_SLA_FILTER_OPTIONS]
                                : pmMode && col.id === 'sla'
                                  ? [...PM_SLA_FILTER_OPTIONS]
                                : [...new Set(
                                  stampedInventory
                                    .map((row) => {
                                      const raw = itsmCompanyMode
                                        ? itsmRecordCellText(row, col.id)
                                        : col.id === 'assigned_to'
                                          ? assignedRecordLabel(row, { itsmCompanyMode })
                                          : pmMode && col.id === 'sla'
                                            ? (pmSlaDisplay(row).primary || '')
                                          : String((row as Record<string, unknown>)[col.id] ?? '');
                                      return String(raw).trim();
                                    })
                                    .filter((v) => v && v !== '—'),
                                )].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
                            }
                            onChange={(next) => {
                              setPage(0);
                              setColumnFilters((prev) => ({ ...prev, [col.id]: next }));
                            }}
                          />
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100 hover:bg-[#EEF5FF]/70">
                      {columns.map((col) => {
                        const raw = (row as Record<string, unknown>)[col.id];
                        const cellPad = embed ? 'px-5 py-2.5' : 'px-3 py-2.5';
                        if (col.id === 'request_id') {
                          return (
                            <td key={col.id} className={`whitespace-nowrap ${cellPad}`}>
                              <span className="inline-block rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[12px] font-semibold tracking-wide text-slate-900 ring-1 ring-slate-200">
                                {displayDashText(raw, '—')}
                              </span>
                            </td>
                          );
                        }
                        if (col.id === 'status') {
                          const reopen = itsmCompanyMode ? itsmReopenedStamp(row) : null;
                          return (
                            <td key={col.id} className={cellPad}>
                              <div className="flex flex-col items-start gap-0.5">
                                <span
                                  className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ring-1 ${statusTone(String(raw || ''))}`}
                                >
                                  {displayDashText(raw || row.status_raw, '—')}
                                </span>
                                {reopen ? (
                                  <span className="text-[11px] font-semibold leading-tight text-orange-700">
                                    {reopen.label}
                                    <span className="block font-medium text-slate-500">{formatWhen(reopen.when)}</span>
                                  </span>
                                ) : null}
                              </div>
                            </td>
                          );
                        }
                        if (itsmCompanyMode && col.id === 'sla') {
                          const sla = itsmSlaDisplay(row);
                          const primary = sla.primary && sla.primary !== '—' ? sla.primary : 'On track';
                          const tone = sla.state === 'breached'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : sla.state === 'hold'
                              ? 'border-slate-200 bg-slate-100 text-slate-600'
                              : sla.state === 'ok' || primary === 'On track' || primary === 'Not Breached'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-slate-50 text-slate-600';
                          return (
                            <td key={col.id} className={`${cellPad} align-top`}>
                              <div className="min-w-[5.5rem]">
                                <span className={`inline-flex max-w-full whitespace-normal break-words rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-snug ${tone}`}>
                                  {primary}
                                </span>
                                {sla.sub ? <p className="mt-1 text-[11px] font-medium tabular-nums text-slate-500">{sla.sub}</p> : null}
                              </div>
                            </td>
                          );
                        }
                        if (itsmCompanyMode && col.id === 'post_assignment') {
                          const elapsed = itsmPostAssignmentDisplay(row);
                          return (
                            <td key={col.id} className={`${cellPad} align-top whitespace-nowrap tabular-nums font-semibold text-slate-800`}>
                              {elapsed.primary && elapsed.primary !== '—' ? elapsed.primary : '—'}
                            </td>
                          );
                        }
                        if (travelMode && col.id === 'sla') {
                          if (isTravelDeadlineSlaProcess(row.process_id)) {
                            const sla = travelDeadlineSlaDisplay(row);
                            const primary = sla.primary || '—';
                            const tone = sla.state === 'breached'
                              ? 'border-rose-200 bg-rose-50 text-rose-700'
                              : sla.state === 'ok'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-slate-50 text-slate-500';
                            return (
                              <td key={col.id} className={cellPad}>
                                <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                                  {primary}
                                </span>
                              </td>
                            );
                          }
                          const sla = travelAirSlaDisplay(row);
                          return (
                            <td key={col.id} className={cellPad}>
                              <span className={`inline-flex max-w-[14rem] whitespace-normal rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-snug ${travelAirSlaTone(sla.state)}`}>
                                {sla.primary}
                              </span>
                            </td>
                          );
                        }
                        if (emsMode && col.id === 'sla') {
                          const sla = emsSlaDisplay(row);
                          const primary = sla.primary || '—';
                          const tone = sla.state === 'breached'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : sla.state === 'ok'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-50 text-slate-500';
                          return (
                            <td key={col.id} className={cellPad}>
                              <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                                {primary}
                              </span>
                            </td>
                          );
                        }
                        if (pmMode && col.id === 'sla') {
                          const sla = pmSlaDisplay(row);
                          const primary = sla.primary || '—';
                          const tone = sla.state === 'breached'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : sla.state === 'ok'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-50 text-slate-500';
                          return (
                            <td key={col.id} className={cellPad}>
                              <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                                {primary}
                              </span>
                            </td>
                          );
                        }
                        if (isDateRecordColumn(col.id) || col.id === 'created_at') {
                          const dateRaw = itsmCompanyMode && col.id === 'closed_at'
                            ? itsmClosedAtDisplay(row)
                            : String(raw || '');
                          return (
                            <td key={col.id} className={`whitespace-nowrap tabular-nums text-slate-600 ${cellPad}`}>
                              {formatWhen(dateRaw)}
                            </td>
                          );
                        }
                        if (col.id === 'policy_deviation_cost') {
                          const n = typeof raw === 'number' ? raw : Number(raw);
                          const blank = raw == null || raw === '' || !Number.isFinite(n);
                          return (
                            <td key={col.id} className={`whitespace-nowrap tabular-nums text-slate-800 ${cellPad}`}>
                              {blank ? '—' : formatInr(n)}
                            </td>
                          );
                        }
                        if (col.id === 'amount') {
                          return (
                            <td key={col.id} className={`whitespace-nowrap tabular-nums text-slate-800 ${cellPad}`}>
                              {formatInr(typeof raw === 'number' ? raw : Number(raw))}
                            </td>
                          );
                        }
                        const text = itsmCompanyMode
                          ? displayDashText(itsmRecordCellText(row, col.id), '—')
                          : col.id === 'assigned_to'
                            ? assignedRecordLabel(row, { itsmCompanyMode })
                            : displayPersonCell(raw);
                        if (itsmCompanyMode && col.id === 'requested_by') {
                          return (
                            <td
                              key={col.id}
                              title={text}
                              className={`${cellPad} min-w-[10rem] max-w-[16rem] whitespace-normal break-words font-medium text-slate-800`}
                            >
                              {text}
                            </td>
                          );
                        }
                        if (itsmCompanyMode && (col.id === 'assigned_to' || col.id === 'closed_by')) {
                          return (
                            <td key={col.id} title={text} className={cellPad}>
                              <MisPersonInitialsCell name={text === '—' ? '' : text} />
                            </td>
                          );
                        }
                        const wrapIds = new Set(['entity', 'company_name', 'website', 'subject', 'form_status', 'source', 'ticket_type', 'category', 'sub_category']);
                        return (
                          <td
                            key={col.id}
                            title={text}
                            className={`${cellPad} text-slate-800 ${
                              wrapIds.has(col.id)
                                ? 'min-w-[11rem] max-w-[18rem] whitespace-normal break-words'
                                : 'max-w-[220px]'
                            }`}
                          >
                            {text}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div
              className={`flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 ${
                embed ? 'mx-[-1.25rem] mb-[-1.25rem] px-5 py-2.5' : 'px-3 py-2.5'
              }`}
            >
              <p className="text-xs text-slate-500">
                Page {page + 1} of {totalPages} · {Number(data.total || 0).toLocaleString('en-IN')} rows
              </p>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={page <= 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </motion.div>
  );
}
