import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import {
  assignedRecordLabel,
  filterAppRecords,
  summarizeAppRecords,
} from '@/lib/appDashboardClientFilter';
import { displayDashText, displayPersonCell, displayWhen, formatInr, isBlankDash } from '@/lib/dashboardEmpty';
import {
  ITSM_CEO_RECORD_COLUMNS,
  stampItsmOccurrenceCounts,
  isItsmSlaBreached,
  itsmClosedAtDisplay,
  itsmExpandTiles,
  itsmIssueOccurrenceKey,
  itsmRecordCellText,
  itsmReopenedStamp,
  itsmSlaDisplay,
  itsmSlaFilterMatches,
} from '@/lib/itsmRecordDisplay';
import {
  EMS_SLA_FILTER_OPTIONS,
  emsExpandTiles,
  emsSlaDisplay,
  emsSlaFilterMatches,
  isEmsCoreColumn,
  isEmsSlaBreached,
} from '@/lib/emsRecordDisplay';
import { isSolarSlaBreached, SOLAR_SLA_FILTER_OPTIONS, solarSlaDisplay, solarSlaFilterMatches } from '@/lib/solarCategory';
import { isP2pSlaBreached, P2P_SLA_FILTER_OPTIONS, p2pSlaDisplay, p2pSlaFilterMatches } from '@/lib/p2pSla';
import { isLeadSlaBreached, LEAD_SLA_FILTER_OPTIONS, leadPublicId, leadSlaDisplay, leadSlaFilterMatches } from '@/lib/leadSla';
import { PM_SLA_FILTER_OPTIONS, pmSlaDisplay, pmSlaFilterMatches } from '@/lib/pmSla';
import {
  isTravelCoreColumn,
  isTravelDeadlineSlaBreached,
  isTravelDeadlineSlaProcess,
  TRAVEL_DEADLINE_SLA_FILTER_OPTIONS,
  travelDeadlineSlaDisplay,
  travelSlaFilterMatches,
  annotateTravelBookingFareRows,
  annotateTravelExpenseAmountRows,
  travelExpandTiles,
  travelPurposeText,
  travelPublicId,
  travelRouteSummary,
  type TravelPackKind,
} from '@/lib/travelRecordDisplay';
import {
  isTravelAirSlaBreached,
  TRAVEL_AIR_SLA_FILTER_OPTIONS,
  travelAirSlaDisplay,
  travelAirSlaTone,
} from '@/lib/travelAirSla';
import TravelRouteBanner from '@/components/feature/TravelRouteBanner';
import TravelWorkflowDialog from '@/components/feature/TravelWorkflowDialog';
import PmWorkflowDialog from '@/components/feature/PmWorkflowDialog';
import EmsWorkflowDialog from '@/components/feature/EmsWorkflowDialog';
import LeadWorkflowDialog from '@/components/feature/LeadWorkflowDialog';
import P2pWorkflowDialog from '@/components/feature/P2pWorkflowDialog';
import SolarWorkflowDialog from '@/components/feature/SolarWorkflowDialog';
import ItsmWorkflowDialog from '@/components/feature/ItsmWorkflowDialog';
import type { AppRecordColumn, AppRecordRow } from '@/services/appRecordsApi';
import { MisMobileRecordCard } from '@/components/feature/MisMobileCards';
import { hasVisibleMisTiles, MisRecordExpandPanel } from '@/components/feature/MisRecordExpandPanel';
import MisPersonInitialsCell from '@/components/feature/MisPersonInitialsCell';
import {
  RecordsColumnDateFilter,
  RecordsColumnHeaderFilter,
  isDateRecordColumn,
} from '@/components/feature/RecordsColumnHeaderFilter';
import { NE_TYPE } from '@/lib/neDashType';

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

function rowDateKey(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(parsed));
    } catch {
      return raw.slice(0, 10);
    }
  }
  return raw.slice(0, 10);
}

type Props = {
  inventory: AppRecordRow[];
  columns?: AppRecordColumn[];
  dataSource?: string;
  entity?: string;
  company?: string;
  department?: string;
  status?: string;
  assigned?: string;
  assignedId?: string;
  /** IT Help Desk Top users drill — Requester Name / Behalf Of only. */
  requester?: string;
  /** IT Help Desk Top users · SR / Incident card scope. */
  ticketKind?: 'sr' | 'incident' | null;
  dateFrom?: string;
  dateTo?: string;
  todayKind?: 'opened' | 'closed';
  itsmCompanyMode?: boolean;
  travelMode?: boolean;
  /** Project Management Tracker — Task ID opens the workflow status chart. */
  pmMode?: boolean;
  travelPackKind?: TravelPackKind | null;
  /** From Travel Booking / Advance / Expense “SLA breached” card — ignored when SLA column filter is set. */
  travelSlaFocus?: 'breached' | null;
  /** From Tech Helpdesk “SLA Breached” card — ignored when SLA column filter is set. */
  itsmSlaFocus?: 'breached' | null;
  /** From Expense Management “SLA Breached” card — ignored when SLA column filter is set. */
  emsSlaFocus?: 'breached' | null;
  emsMode?: boolean;
  /** From Solar Expense “SLA Breached” card — ignored when SLA column filter is set. */
  solarSlaFocus?: 'breached' | null;
  solarMode?: boolean;
  /** From Procurement to Pay “SLA Breached” card — ignored when SLA column filter is set. */
  p2pSlaFocus?: 'breached' | null;
  p2pMode?: boolean;
  /** From Lead Tracker “SLA Breached” card — ignored when SLA column filter is set. */
  leadSlaFocus?: 'breached' | null;
  leadMode?: boolean;
  leadWebsiteMode?: boolean;
  activityDates?: boolean;
  filterAnimating?: boolean;
  inventoryLoading?: boolean;
  /** Rows after header + MIS column filters, without KPI status — parent recounts cards. */
  onColumnScopedRowsChange?: (payload: { kpiRows: AppRecordRow[]; sourceRows: AppRecordRow[] }) => void;
  /** Controlled Times occurred / Top tickets drill-down (Category||Sub Category). */
  occurrenceFocus?: { key: string; label: string } | null;
  onOccurrenceFocusChange?: (next: { key: string; label: string } | null) => void;
};

export default function EmbedAppRecordsTable({
  inventory,
  columns: columnsProp,
  dataSource,
  entity = 'all',
  company = 'all',
  department = 'all',
  status = 'all',
  assigned,
  assignedId,
  requester,
  ticketKind = null,
  dateFrom,
  dateTo,
  todayKind,
  itsmCompanyMode = false,
  travelMode = false,
  pmMode = false,
  travelPackKind = null,
  travelSlaFocus = null,
  itsmSlaFocus = null,
  emsSlaFocus = null,
  emsMode = false,
  solarSlaFocus = null,
  solarMode = false,
  p2pSlaFocus = null,
  p2pMode = false,
  leadSlaFocus = null,
  leadMode = false,
  leadWebsiteMode = false,
  activityDates = false,
  filterAnimating = false,
  inventoryLoading = false,
  onColumnScopedRowsChange,
  occurrenceFocus = null,
  onOccurrenceFocusChange,
}: Props) {
  const [page, setPage] = useState(0);
  const [workflowRow, setWorkflowRow] = useState<AppRecordRow | null>(null);
  const workflowEnabled = travelMode || pmMode || emsMode || p2pMode || solarMode || itsmCompanyMode;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [dateFilters, setDateFilters] = useState<Record<string, { from: string; to: string }>>({});
  /** Category||Sub Category key from a Times occurred click (uncontrolled). */
  const [localOccurrenceFocusKey, setLocalOccurrenceFocusKey] = useState<string | null>(null);
  const [localOccurrenceFocusLabel, setLocalOccurrenceFocusLabel] = useState<string>('');
  const occurrenceControlled = typeof onOccurrenceFocusChange === 'function';
  const occurrenceFocusKey = occurrenceControlled
    ? (occurrenceFocus?.key || null)
    : localOccurrenceFocusKey;
  const occurrenceFocusLabel = occurrenceControlled
    ? (occurrenceFocus?.label || '')
    : localOccurrenceFocusLabel;
  const setOccurrenceFocus = (next: { key: string; label: string } | null) => {
    if (occurrenceControlled) {
      onOccurrenceFocusChange?.(next);
      return;
    }
    setLocalOccurrenceFocusKey(next?.key || null);
    setLocalOccurrenceFocusLabel(next?.label || '');
  };
  const pageSize = 10;

  useEffect(() => {
    setPage(0);
    setColumnFilters({});
    setDateFilters({});
    if (!occurrenceControlled) {
      setLocalOccurrenceFocusKey(null);
      setLocalOccurrenceFocusLabel('');
    }
  }, [entity, company, department, status, assigned, assignedId, requester, ticketKind, dateFrom, dateTo, todayKind, travelSlaFocus, itsmSlaFocus, emsSlaFocus, solarSlaFocus, p2pSlaFocus, leadSlaFocus, occurrenceControlled]);

  useEffect(() => {
    if (occurrenceControlled) setPage(0);
  }, [occurrenceFocus?.key, occurrenceControlled]);

  const fareReadyInventory = useMemo(
    () => (travelMode
      ? annotateTravelExpenseAmountRows(annotateTravelBookingFareRows(inventory))
      : inventory),
    [inventory, travelMode],
  );

  const scoped = useMemo(
    () => {
      let rows = filterAppRecords(fareReadyInventory, {
        entity,
        company,
        department,
        status,
        assigned,
        assignedId,
        requester,
        ticketKind: ticketKind || undefined,
        dateFrom,
        dateTo,
        todayKind,
        itsmCompanyMode,
        travelMode,
        leadMode,
        leadWebsiteMode,
        activityDates,
      });
      // Pack card focus applies only until the SLA column filter is used.
      if (travelMode && travelSlaFocus === 'breached' && !(columnFilters.sla && columnFilters.sla !== 'all')) {
        rows = rows.filter((row) => (
          travelPackKind === 'advance' || travelPackKind === 'expense' || isTravelDeadlineSlaProcess(row.process_id)
            ? isTravelDeadlineSlaBreached(row)
            : isTravelAirSlaBreached(row)
        ));
      }
      if (itsmCompanyMode && itsmSlaFocus === 'breached' && !(columnFilters.sla && columnFilters.sla !== 'all')) {
        rows = rows.filter((row) => isItsmSlaBreached(row));
      }
      if (emsMode && emsSlaFocus === 'breached' && !(columnFilters.sla && columnFilters.sla !== 'all')) {
        rows = rows.filter((row) => isEmsSlaBreached(row));
      }
      if (solarMode && solarSlaFocus === 'breached' && !(columnFilters.sla && columnFilters.sla !== 'all')) {
        rows = rows.filter((row) => isSolarSlaBreached(row));
      }
      if (p2pMode && p2pSlaFocus === 'breached' && !(columnFilters.sla && columnFilters.sla !== 'all')) {
        rows = rows.filter((row) => isP2pSlaBreached(row));
      }
      if (leadMode && leadSlaFocus === 'breached' && !(columnFilters.sla && columnFilters.sla !== 'all')) {
        rows = rows.filter((row) => isLeadSlaBreached(row));
      }
      if (!itsmCompanyMode) return rows;
      const stamped = stampItsmOccurrenceCounts(rows);
      return [...stamped].sort((a, b) => {
        const right = new Date(String(b.created_at || 0)).getTime() || 0;
        const left = new Date(String(a.created_at || 0)).getTime() || 0;
        if (right !== left) return right - left;
        return String(b.request_id || '').localeCompare(String(a.request_id || ''));
      });
    },
    [fareReadyInventory, entity, company, department, status, assigned, assignedId, requester, ticketKind, dateFrom, dateTo, todayKind, itsmCompanyMode, travelMode, travelPackKind, emsMode, solarMode, p2pMode, leadMode, leadWebsiteMode, activityDates, travelSlaFocus, itsmSlaFocus, emsSlaFocus, solarSlaFocus, p2pSlaFocus, leadSlaFocus, columnFilters.sla],
  );

  const columns: AppRecordColumn[] = columnsProp?.length
    ? columnsProp
    : itsmCompanyMode
      ? ITSM_CEO_RECORD_COLUMNS
      : [
        { id: 'request_id', label: 'Request ID' },
        { id: 'subject', label: 'Subject' },
        { id: 'assigned_to', label: 'Assigned to' },
        { id: 'status', label: 'Status' },
        { id: 'entity', label: 'Entity' },
        { id: leadWebsiteMode ? 'website' : 'company_name', label: leadWebsiteMode ? 'Website' : 'Company name' },
        { id: 'created_at', label: 'Created' },
      ];

  const isEmptyCell = (value: unknown) => isBlankDash(value);

  const cellValue = (row: AppRecordRow, col: AppRecordColumn) => {
    if (itsmCompanyMode) {
      if (col.id === 'closed_at') return formatWhen(itsmClosedAtDisplay(row));
      if (col.id === 'created_at' || col.id === 'reopened_at') {
        return formatWhen(String((row as Record<string, unknown>)[col.id] || ''));
      }
      return displayDashText(itsmRecordCellText(row, col.id), '—');
    }
    const raw = (row as Record<string, unknown>)[col.id];
    if (col.id === 'request_id') return leadMode ? leadPublicId(row) : travelMode ? travelPublicId(row) : displayDashText(raw, '—');
    if (col.id === 'status') return displayDashText(raw || row.status_raw, '—');
    if (isDateRecordColumn(col.id)) return formatWhen(String(raw || ''));
    if (col.id === 'assigned_to') return assignedRecordLabel(row, { itsmCompanyMode });
    if (col.id === 'purpose') return displayDashText(travelPurposeText(row), '—');
    if (col.id === 'sla' && travelMode) {
      if (travelPackKind === 'advance' || travelPackKind === 'expense' || isTravelDeadlineSlaProcess(row.process_id)) {
        return travelDeadlineSlaDisplay(row).primary || '—';
      }
      return travelAirSlaDisplay(row).primary || '—';
    }
    if (col.id === 'sla' && emsMode) return emsSlaDisplay(row).primary || '—';
    if (col.id === 'sla' && solarMode) return solarSlaDisplay(row).primary || '—';
    if (col.id === 'sla' && p2pMode) return p2pSlaDisplay(row).primary || '—';
    if (col.id === 'sla' && leadMode) return leadSlaDisplay(row).primary || '—';
    if (col.id === 'sla') return pmSlaDisplay(row).primary || '—';
    if (col.id === 'policy_deviation_cost') {
      if (raw == null || raw === '') return '—';
      const n = typeof raw === 'number' ? raw : Number(raw);
      return Number.isFinite(n) ? formatInr(n) : '—';
    }
    if (col.id === 'amount' || col.id === 'raised_amount') {
      return formatInr(typeof raw === 'number' ? raw : Number(raw));
    }
    if (col.id === 'requested_by' || col.id === 'closed_by') return displayPersonCell(raw);
    return displayPersonCell(raw);
  };

  const columnFilterOptions = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const col of columns) {
      if (isDateRecordColumn(col.id)) continue;
      if (travelMode && col.id === 'sla') {
        map[col.id] = (travelPackKind === 'advance' || travelPackKind === 'expense')
          ? [...TRAVEL_DEADLINE_SLA_FILTER_OPTIONS]
          : [...TRAVEL_AIR_SLA_FILTER_OPTIONS];
        continue;
      }
      if (emsMode && col.id === 'sla') {
        map[col.id] = [...EMS_SLA_FILTER_OPTIONS];
        continue;
      }
      if (leadMode && col.id === 'sla') {
        map[col.id] = [...LEAD_SLA_FILTER_OPTIONS];
        continue;
      }
      if (p2pMode && col.id === 'sla') {
        map[col.id] = [...P2P_SLA_FILTER_OPTIONS];
        continue;
      }
      if (solarMode && col.id === 'sla') {
        map[col.id] = [...SOLAR_SLA_FILTER_OPTIONS];
        continue;
      }
      if (!travelMode && !emsMode && !solarMode && !p2pMode && !leadMode && !itsmCompanyMode && col.id === 'sla') {
        map[col.id] = [...PM_SLA_FILTER_OPTIONS];
        continue;
      }
      const values = new Set<string>();
      for (const row of scoped) {
        const raw = cellValue(row, col);
        const text = String(raw || '').trim();
        if (!text || text === '—') continue;
        values.add(text);
      }
      map[col.id] = [...values].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
    }
    return map;
  }, [scoped, columns, itsmCompanyMode, travelMode, travelPackKind, emsMode, solarMode, p2pMode, leadMode]);

  const applyColumnAndDateFilters = (rows: AppRecordRow[], omitCols: string[] = []) => {
    const skip = new Set(omitCols);
    const activeValues = Object.entries(columnFilters).filter(([colId, v]) => v && v !== 'all' && !skip.has(colId));
    const activeDates = Object.entries(dateFilters).filter(([, range]) => range.from || range.to);
    if (!activeValues.length && !activeDates.length) return rows;
    return rows.filter((row) => {
      const valueOk = activeValues.every(([colId, wanted]) => {
        if (travelMode && colId === 'sla') {
          return travelSlaFilterMatches(row, wanted);
        }
        if (!travelMode && !emsMode && !solarMode && !p2pMode && !leadMode && !itsmCompanyMode && colId === 'sla') {
          return pmSlaFilterMatches(row, wanted);
        }
        if (emsMode && colId === 'sla') {
          return emsSlaFilterMatches(row, wanted);
        }
        if (leadMode && colId === 'sla') {
          return leadSlaFilterMatches(row, wanted);
        }
        if (p2pMode && colId === 'sla') {
          return p2pSlaFilterMatches(row, wanted);
        }
        if (solarMode && colId === 'sla') {
          return solarSlaFilterMatches(row, wanted);
        }
        if (itsmCompanyMode && colId === 'sla') {
          return itsmSlaFilterMatches(row, wanted);
        }
        const col = columns.find((c) => c.id === colId) || { id: colId, label: colId };
        return String(cellValue(row, col)).trim() === wanted;
      });
      if (!valueOk) return false;
      return activeDates.every(([colId, range]) => {
        const rawDate = itsmCompanyMode && colId === 'closed_at'
          ? itsmClosedAtDisplay(row)
          : (row as Record<string, unknown>)[colId];
        const key = rowDateKey(rawDate);
        if (!key) return false;
        if (range.from && key < range.from) return false;
        if (range.to && key > range.to) return false;
        return true;
      });
    });
  };

  const filtered = useMemo(() => {
    let rows = applyColumnAndDateFilters(scoped);
    if (itsmCompanyMode && occurrenceFocusKey) {
      rows = rows.filter((row) => itsmIssueOccurrenceKey(row) === occurrenceFocusKey);
    }
    return rows;
  }, [scoped, columnFilters, dateFilters, columns, itsmCompanyMode, occurrenceFocusKey]);

  const headerNoStatus = useMemo(
    () => filterAppRecords(inventory, {
      entity,
      company,
      department,
      assigned,
      assignedId,
      requester,
      ticketKind: ticketKind || undefined,
      dateFrom,
      dateTo,
      itsmCompanyMode,
      travelMode,
      leadWebsiteMode,
      activityDates,
    }),
    [
      inventory,
      entity,
      company,
      department,
      assigned,
      assignedId,
      requester,
      ticketKind,
      dateFrom,
      dateTo,
      itsmCompanyMode,
      travelMode,
      leadWebsiteMode,
      activityDates,
    ],
  );

  const columnScopedForKpis = useMemo(
    () => applyColumnAndDateFilters(headerNoStatus),
    [headerNoStatus, columnFilters, dateFilters, columns, itsmCompanyMode],
  );

  // Same as Head / newceo: Source column does not hide the other 3 channels.
  const columnScopedForSource = useMemo(
    () => applyColumnAndDateFilters(headerNoStatus, ['source']),
    [headerNoStatus, columnFilters, dateFilters, columns, itsmCompanyMode],
  );

  useEffect(() => {
    onColumnScopedRowsChange?.({ kpiRows: columnScopedForKpis, sourceRows: columnScopedForSource });
  }, [columnScopedForKpis, columnScopedForSource, onColumnScopedRowsChange]);

  const summary = useMemo(() => summarizeAppRecords(filtered), [filtered]);

  const pageItems = useMemo(() => {
    const off = page * pageSize;
    return filtered.slice(off, off + pageSize);
  }, [filtered, page]);

  const visibleColumns = useMemo(() => {
    if (itsmCompanyMode) return columns;
    if (travelMode) {
      if (!pageItems.length) {
        return columns.filter((col) => isTravelCoreColumn(col.id, travelPackKind));
      }
      return columns.filter((col) => {
        if (isTravelCoreColumn(col.id, travelPackKind)) return true;
        if (col.id === 'purpose') return pageItems.some((row) => Boolean(travelPurposeText(row)));
        return pageItems.some((row) => !isEmptyCell((row as Record<string, unknown>)[col.id]));
      });
    }
    if (emsMode) {
      if (!pageItems.length) {
        return columns.filter((col) => isEmsCoreColumn(col.id));
      }
      return columns.filter((col) => {
        if (isEmsCoreColumn(col.id)) return true;
        // SLA is derived from expected_at / Deadline — not a raw row.sla field.
        if (col.id === 'sla') return true;
        return pageItems.some((row) => !isEmptyCell((row as Record<string, unknown>)[col.id]));
      });
    }
    if (!pageItems.length) return columns;
    const always = new Set(['request_id', 'subject', 'status', 'entity', 'company_name', 'website', 'created_at', 'sla']);
    return columns.filter((col) => {
      if (always.has(col.id) || isDateRecordColumn(col.id)) return true;
      return pageItems.some((row) => !isEmptyCell((row as Record<string, unknown>)[col.id]));
    });
  }, [columns, emsMode, itsmCompanyMode, pageItems, travelMode, travelPackKind]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const filtersActive = Object.values(columnFilters).some((v) => v && v !== 'all')
    || Object.values(dateFilters).some((range) => range.from || range.to)
    || Boolean(occurrenceFocusKey);

  const clearColumnFilters = () => {
    setPage(0);
    setColumnFilters({});
    setDateFilters({});
    setOccurrenceFocus(null);
  };

  const showLoader = filterAnimating || inventoryLoading;
  const expandEnabled = false;
  const expandTilesFor = (row: AppRecordRow) => {
    if (travelMode) {
      const route = travelRouteSummary(row);
      return travelExpandTiles(row, {
        hideRouteFields: Boolean(route),
        hideTravelMode: travelPackKind === 'booking',
      });
    }
    return emsMode ? emsExpandTiles(row) : itsmExpandTiles(row);
  };
  const expandBannerFor = (row: AppRecordRow) => {
    if (!travelMode) return null;
    const route = travelRouteSummary(row);
    return route ? <TravelRouteBanner {...route} /> : null;
  };
  const rowCanExpand = (row: AppRecordRow) => (
    expandEnabled && (hasVisibleMisTiles(expandTilesFor(row)) || Boolean(expandBannerFor(row)))
  );
  const showExpandColumn = expandEnabled && pageItems.some((row) => rowCanExpand(row));
  const showWorkflowDrillColumn = emsMode || leadMode;

  return (
    <div className="relative rounded-xl border border-slate-100 bg-white p-5 shadow-[0_4px_18px_rgba(112,144,176,0.12)]">
      {showLoader && pageItems.length ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-white/60 backdrop-blur-[1px]">
          <Loader2 className="h-6 w-6 animate-spin text-[#3977BE]" />
        </div>
      ) : null}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className={NE_TYPE.sectionTitle}>Records</h3>
          {occurrenceFocusKey ? (
            <button
              type="button"
              onClick={() => {
                setOccurrenceFocus(null);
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
        <div className="flex items-center gap-2">
          {filtersActive ? (
            <button
              type="button"
              onClick={clearColumnFilters}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-600 hover:bg-rose-50 hover:text-rose-700"
            >
              <X className="h-3 w-3" />
              Clear filters
            </button>
          ) : null}
          <span className="text-xs font-semibold tabular-nums text-slate-500">
            {Number(summary.total || 0).toLocaleString('en-IN')} rows
            {dataSource === 'live_cache' ? ' · cached' : ''}
          </span>
        </div>
      </div>

      {showLoader && !pageItems.length ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#3977BE]" />
          Loading records…
        </div>
      ) : !pageItems.length ? (
        <p className="py-10 text-center text-sm text-slate-500">No records match these filters.</p>
      ) : (
        <>
          <div className="space-y-2.5 lg:hidden">
            {pageItems.map((row) => {
              const titleCol = visibleColumns.find((c) => c.id === 'subject') || visibleColumns[0];
              const idCol = visibleColumns.find((c) => c.id === 'request_id');
              const statusCol = visibleColumns.find((c) => c.id === 'status');
              const previewIds = itsmCompanyMode
                ? new Set(['requested_by', 'company_name', 'assigned_to', 'form_status', 'source', 'category', 'sub_category', 'laptop_label', 'ticket_type', 'created_at', 'closed_at'])
                : travelMode
                  ? new Set(
                    travelPackKind === 'booking'
                      ? ['requested_by', 'assigned_to', 'purpose', 'from_city', 'to_city', 'trip_type', 'created_at']
                      : ['requested_by', 'assigned_to', 'purpose', 'created_at'],
                  )
                  : emsMode
                    ? new Set(['requested_by', 'assigned_to', 'expense_type', 'entity', 'sla', 'created_at'])
                  : new Set(['assigned_to', 'entity', 'company_name', 'created_at']);
              const personCols = new Set(['assigned_to', 'closed_by']);
              const displayField = (col: AppRecordColumn) => {
                const text = cellValue(row, col);
                if (itsmCompanyMode && personCols.has(col.id)) {
                  return <MisPersonInitialsCell name={text === '—' ? '' : text} />;
                }
                return text;
              };
              const requestLabel = idCol ? cellValue(row, idCol) : '';
              const fields = visibleColumns
                .filter((c) => previewIds.has(c.id))
                .map((c) => ({ label: c.label, value: displayField(c) }));
              const extraFields = visibleColumns
                .filter((c) => !previewIds.has(c.id) && c.id !== titleCol?.id && c.id !== idCol?.id && c.id !== statusCol?.id)
                .map((c) => ({ label: c.label, value: displayField(c) }))
                .filter((field) => {
                  const text = typeof field.value === 'string' ? field.value.trim() : '';
                  return Boolean(text) && text !== '—';
                });
              return (
                <MisMobileRecordCard
                  key={row.id}
                  title={cellValue(row, titleCol || { id: 'subject', label: 'Subject' })}
                  subtitle={idCol ? (
                    (emsMode || leadMode || travelMode || pmMode || itsmCompanyMode || p2pMode || solarMode) && requestLabel !== '—' ? (
                      <span className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-expanded={workflowRow?.id === row.id}
                          aria-label={workflowRow?.id === row.id ? 'Hide workflow status' : `Workflow status for ${requestLabel}`}
                          onClick={() => setWorkflowRow(workflowRow?.id === row.id ? null : row)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        >
                          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${workflowRow?.id === row.id ? 'rotate-180' : ''}`} />
                        </button>
                        <span className="font-mono font-semibold">{requestLabel}</span>
                      </span>
                    ) : workflowEnabled ? (
                      <button
                        type="button"
                        className="font-mono font-semibold text-[#0F766E] underline-offset-2 hover:underline"
                        onClick={() => setWorkflowRow(row)}
                      >
                        {requestLabel}
                      </button>
                    ) : requestLabel
                  ) : undefined}
                  badge={statusCol ? (
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ring-1 ${statusTone(String(row.status || ''))}`}>
                      {cellValue(row, statusCol)}
                    </span>
                  ) : undefined}
                  fields={fields}
                  extraFields={extraFields}
                  extra={rowCanExpand(row) ? <MisRecordExpandPanel tiles={expandTilesFor(row)} banner={expandBannerFor(row)} inset /> : undefined}
                />
              );
            })}
          </div>
          <div className="-mx-5 -mb-5 hidden overflow-x-auto overflow-y-visible lg:block">
            <table className="w-full min-w-[780px] text-sm">
              <thead className={NE_TYPE.tableHead}>
                <tr className="border-b border-slate-200">
                  {showExpandColumn ? <th className="w-10 px-3 py-3" aria-hidden /> : null}
                  {showWorkflowDrillColumn ? <th className="w-10 px-2 py-3" aria-hidden /> : null}
                  {visibleColumns.map((col) => (
                    <th key={col.id} className={`${NE_TYPE.tableHeadCell} font-semibold`}>
                      {isDateRecordColumn(col.id) ? (
                        <RecordsColumnDateFilter
                          label={col.label}
                          from={dateFilters[col.id]?.from || ''}
                          to={dateFilters[col.id]?.to || ''}
                          onFromChange={(next) => {
                            setPage(0);
                            setDateFilters((prev) => ({
                              ...prev,
                              [col.id]: { from: next, to: prev[col.id]?.to || '' },
                            }));
                          }}
                          onToChange={(next) => {
                            setPage(0);
                            setDateFilters((prev) => ({
                              ...prev,
                              [col.id]: { from: prev[col.id]?.from || '', to: next },
                            }));
                          }}
                          onClear={() => {
                            setPage(0);
                            setDateFilters((prev) => {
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
                          options={columnFilterOptions[col.id] || []}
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
                {pageItems.map((row) => {
                  const rowId = String(row.id || row.request_id || '');
                  const canExpand = rowCanExpand(row);
                  const expanded = canExpand && expandedId === rowId;
                  return (
                  <Fragment key={rowId}>
                  <tr className="border-t border-slate-100 hover:bg-[#EEF5FF]/70">
                    {showExpandColumn ? (
                      <td className="px-3 py-2.5">
                        {canExpand ? (
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-label={expanded ? 'Hide details' : 'Show details'}
                          onClick={() => setExpandedId(expanded ? null : rowId)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        >
                          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                        </button>
                        ) : null}
                      </td>
                    ) : null}
                    {showWorkflowDrillColumn ? (
                      <td className="px-2 py-2.5">
                        {String(row.request_id || '').trim() ? (
                          <button
                            type="button"
                            aria-expanded={workflowRow?.id === row.id}
                            aria-label={workflowRow?.id === row.id ? 'Hide workflow status' : `Workflow status for ${String(row.request_id)}`}
                            onClick={() => setWorkflowRow(workflowRow?.id === row.id ? null : row)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          >
                            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${workflowRow?.id === row.id ? 'rotate-180' : ''}`} />
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                    {visibleColumns.map((col) => {
                      const raw = (row as Record<string, unknown>)[col.id];
                      if (col.id === 'amount' || col.id === 'raised_amount' || col.id === 'policy_deviation_cost') {
                        const blankPolicy = col.id === 'policy_deviation_cost' && (raw == null || raw === '');
                        const amountNum = typeof raw === 'number' ? raw : Number(raw);
                        return (
                          <td key={col.id} className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums font-semibold text-slate-800">
                            {blankPolicy || (col.id === 'policy_deviation_cost' && !Number.isFinite(amountNum))
                              ? '—'
                              : formatInr(amountNum)}
                          </td>
                        );
                      }
                      if (col.id === 'request_id') {
                        const requestLabel = leadMode ? leadPublicId(row) : travelMode ? travelPublicId(row) : displayDashText(raw, '—');
                        const openWorkflow = () => setWorkflowRow(workflowRow?.id === row.id ? null : row);
                        return (
                          <td key={col.id} className="whitespace-nowrap px-5 py-2.5">
                            {(travelMode || pmMode || itsmCompanyMode || p2pMode || solarMode) && requestLabel !== '—' ? (
                              <span className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  aria-expanded={workflowRow?.id === row.id}
                                  aria-label={workflowRow?.id === row.id ? 'Hide workflow status' : `Workflow status for ${requestLabel}`}
                                  onClick={openWorkflow}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                >
                                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${workflowRow?.id === row.id ? 'rotate-180' : ''}`} />
                                </button>
                                <button
                                  type="button"
                                  onClick={openWorkflow}
                                  className="inline-block rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[12px] font-semibold tracking-wide text-slate-900 ring-1 ring-slate-200 hover:bg-[#F0FDFA] hover:ring-[#99F6E4]"
                                >
                                  {requestLabel}
                                </button>
                              </span>
                            ) : workflowEnabled && !emsMode && !leadMode && !pmMode && !itsmCompanyMode && !p2pMode && !solarMode && requestLabel !== '—' ? (
                              <button
                                type="button"
                                onClick={() => setWorkflowRow(row)}
                                className="inline-block rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[12px] font-semibold tracking-wide text-slate-900 ring-1 ring-slate-200 hover:bg-[#F0FDFA] hover:ring-[#99F6E4]"
                              >
                                {requestLabel}
                              </button>
                            ) : (
                              <span className="inline-block rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[12px] font-semibold tracking-wide text-slate-900 ring-1 ring-slate-200">
                                {requestLabel}
                              </span>
                            )}
                          </td>
                        );
                      }
                      if (col.id === 'status') {
                        const reopen = itsmCompanyMode ? itsmReopenedStamp(row) : null;
                        return (
                          <td key={col.id} className="px-5 py-2.5">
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
                          <td key={col.id} className="px-5 py-2.5 align-top">
                            <div className="min-w-[5.5rem]">
                              <span className={`inline-flex max-w-full whitespace-normal break-words rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-snug ${tone}`}>
                                {primary}
                              </span>
                              {sla.sub ? <p className="mt-1 text-[11px] font-medium tabular-nums text-slate-500">{sla.sub}</p> : null}
                            </div>
                          </td>
                        );
                      }
                      if (travelMode && col.id === 'sla') {
                        if (travelPackKind === 'advance' || travelPackKind === 'expense' || isTravelDeadlineSlaProcess(row.process_id)) {
                          const sla = travelDeadlineSlaDisplay(row);
                          const primary = sla.primary || '—';
                          const tone = sla.state === 'breached'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : sla.state === 'ok'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-50 text-slate-500';
                          return (
                            <td key={col.id} className="px-5 py-2.5">
                              <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                                {primary}
                              </span>
                            </td>
                          );
                        }
                        const sla = travelAirSlaDisplay(row);
                        return (
                          <td key={col.id} className="px-5 py-2.5">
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
                          <td key={col.id} className="px-5 py-2.5">
                            <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                              {primary}
                            </span>
                          </td>
                        );
                      }
                      if (solarMode && col.id === 'sla') {
                        const sla = solarSlaDisplay(row);
                        const primary = sla.primary || '—';
                        const tone = sla.state === 'breached'
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : sla.state === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-50 text-slate-500';
                        return (
                          <td key={col.id} className="px-5 py-2.5">
                            <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                              {primary}
                            </span>
                          </td>
                        );
                      }
                      if (p2pMode && col.id === 'sla') {
                        const sla = p2pSlaDisplay(row);
                        const primary = sla.primary || '—';
                        const tone = sla.state === 'breached'
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : sla.state === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-50 text-slate-500';
                        return (
                          <td key={col.id} className="px-5 py-2.5">
                            <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                              {primary}
                            </span>
                          </td>
                        );
                      }
                      if (leadMode && col.id === 'sla') {
                        const sla = leadSlaDisplay(row);
                        const primary = sla.primary || '—';
                        const tone = sla.state === 'breached'
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : sla.state === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-50 text-slate-500';
                        return (
                          <td key={col.id} className="px-5 py-2.5">
                            <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                              {primary}
                            </span>
                          </td>
                        );
                      }
                      if (col.id === 'sla') {
                        const sla = pmSlaDisplay(row);
                        const primary = sla.primary || '—';
                        const tone = sla.state === 'breached' || sla.state === 'late'
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : sla.state === 'due_today'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : sla.state === 'ok' || sla.state === 'at_risk'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-50 text-slate-500';
                        return (
                          <td key={col.id} className="px-5 py-2.5">
                            <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>
                              {primary}
                            </span>
                          </td>
                        );
                      }
                      if (isDateRecordColumn(col.id)) {
                        const dateRaw = itsmCompanyMode && col.id === 'closed_at'
                          ? itsmClosedAtDisplay(row)
                          : String(raw || '');
                        return (
                          <td key={col.id} className="whitespace-nowrap px-5 py-2.5 tabular-nums text-slate-600">
                            {formatWhen(dateRaw)}
                          </td>
                        );
                      }
                      const text = itsmCompanyMode
                        ? displayDashText(itsmRecordCellText(row, col.id), '—')
                        : col.id === 'assigned_to'
                          ? assignedRecordLabel(row, { itsmCompanyMode })
                          : col.id === 'purpose'
                            ? displayDashText(travelPurposeText(row), '—')
                            : displayPersonCell(raw);
                      if (itsmCompanyMode && col.id === 'requested_by') {
                        return (
                          <td
                            key={col.id}
                            title={text}
                            className="min-w-[10rem] max-w-[16rem] whitespace-normal break-words px-5 py-2.5 font-medium text-slate-800"
                          >
                            {text}
                          </td>
                        );
                      }
                      const personCols = new Set(['assigned_to', 'closed_by']);
                      if (itsmCompanyMode && personCols.has(col.id)) {
                        return (
                          <td key={col.id} title={text} className="px-5 py-2.5">
                            <MisPersonInitialsCell name={text === '—' ? '' : text} />
                          </td>
                        );
                      }
                      const wrapIds = new Set(['entity', 'company_name', 'website', 'subject', 'purpose', 'from_city', 'to_city', 'trip_type', 'form_status', 'source', 'ticket_type', 'category', 'sub_category', 'laptop_label', 'expense_type']);
                      return (
                        <td
                          key={col.id}
                          title={text}
                          className={`px-5 py-2.5 text-slate-800 ${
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
                  {expanded ? (
                    <tr>
                      <td colSpan={visibleColumns.length + (showExpandColumn ? 1 : 0)} className="p-0">
                        <MisRecordExpandPanel tiles={expandTilesFor(row)} banner={expandBannerFor(row)} />
                      </td>
                    </tr>
                  ) : null}
                  </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filtered.length > 0 ? (
            <div className="mt-4 flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <span className="mr-auto text-xs tabular-nums text-slate-500">
                {filtered.length === 0
                  ? '0'
                  : `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, filtered.length)} of ${filtered.length.toLocaleString('en-IN')}`}
              </span>
              <button
                type="button"
                disabled={page <= 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <span className="text-xs tabular-nums text-slate-500">
                {page + 1} / {totalPages}
              </span>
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
          ) : null}
        </>
      )}
      {travelMode ? <TravelWorkflowDialog row={workflowRow} onClose={() => setWorkflowRow(null)} /> : null}
      {pmMode ? <PmWorkflowDialog row={workflowRow} onClose={() => setWorkflowRow(null)} /> : null}
      {emsMode ? <EmsWorkflowDialog row={workflowRow} onClose={() => setWorkflowRow(null)} /> : null}
      {leadMode ? <LeadWorkflowDialog row={workflowRow} onClose={() => setWorkflowRow(null)} /> : null}
      {p2pMode ? <P2pWorkflowDialog row={workflowRow} onClose={() => setWorkflowRow(null)} /> : null}
      {solarMode ? <SolarWorkflowDialog row={workflowRow} onClose={() => setWorkflowRow(null)} /> : null}
      {itsmCompanyMode ? <ItsmWorkflowDialog row={workflowRow} onClose={() => setWorkflowRow(null)} /> : null}
    </div>
  );
}
