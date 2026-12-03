import { apiV1Fetch, isBackendApiMode } from './backendApi';
import type { KissflowApplication } from '@/mocks/applications';
import { stampItsmRequesterNames } from '@/lib/itsmRecordDisplay';
import { normalizeTravelRecordItems } from '@/lib/travelRecordDisplay';

export type AppRecordColumn = { id: string; label: string };

export type AppRecordRow = {
  id: string;
  request_id?: string;
  subject?: string;
  assigned_to?: string;
  requested_by?: string;
  status?: string;
  status_raw?: string;
  entity?: string;
  current_step?: string;
  process_id?: string;
  created_at?: string | null;
  amount?: number | null;
  [key: string]: unknown;
};

export type AppRecordsResponse = {
  application_id: string;
  environment: string;
  data_source?: string;
  total: number;
  limit: number;
  offset: number;
  columns: AppRecordColumn[];
  items: AppRecordRow[];
  generated_at?: string;
  summary?: { total: number; open: number; closed: number; rejected: number };
  inventory_summary?: { total: number; open: number; closed: number; rejected: number };
  filter_options?: {
    entities?: Array<{ id: string; label: string; count?: number }>;
    assignees?: string[];
    requesters?: string[];
    show_assigned?: boolean;
    show_requester?: boolean;
    show_entity?: boolean;
  };
};

const APP_RECORDS_CACHE_PREFIX = 'refex:app-records:v18';
const APP_RECORDS_CACHE_STALE_MS = 5 * 60 * 1000;
/** Keep MIS/records on screen across longer gaps — mirror revalidate refreshes quietly. */
const APP_RECORDS_CACHE_MAX_MS = 7 * 24 * 60 * 60 * 1000;

type AppRecordsCacheEntry = { ts: number; data: AppRecordsResponse };

function toDbEnvironment(environment: KissflowApplication['environment'] | string): string {
  const e = String(environment || 'Production');
  return e === 'Production' || e.toLowerCase() === 'production' ? 'production' : 'development';
}

function buildRecordsQueryKey(opts: {
  environment?: string;
  entity?: string;
  status?: string;
  search?: string;
  assigned?: string;
  requester?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}) {
  return [
    opts.environment || 'production',
    opts.entity || 'all',
    opts.status || 'all',
    opts.search || '',
    opts.assigned || '',
    opts.requester || '',
    opts.dateFrom || '',
    opts.dateTo || '',
    opts.limit ?? 50,
    opts.offset ?? 0,
  ].join('|');
}

function recordsCacheKey(applicationId: string, queryKey: string) {
  return `${APP_RECORDS_CACHE_PREFIX}:${applicationId}:${queryKey}`;
}

function readRecordsCache(applicationId: string, queryKey: string, allowStale = false): AppRecordsResponse | null {
  try {
    const raw = sessionStorage.getItem(recordsCacheKey(applicationId, queryKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppRecordsCacheEntry;
    if (!parsed?.data?.application_id) return null;
    const age = Date.now() - parsed.ts;
    if (age > APP_RECORDS_CACHE_MAX_MS) return null;
    if (!allowStale && age > APP_RECORDS_CACHE_STALE_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function isTravelApplicationId(applicationId: string): boolean {
  return /travel|expense_and_travel/i.test(applicationId);
}

function isItsmApplicationId(applicationId: string): boolean {
  return /itsm|service_management|it_service/i.test(applicationId);
}

/** Every records consumer (dashboard, Records tab, user management; main + embed) reads rows through here. */
function normalizeRecordItems(applicationId: string, items: AppRecordRow[]): AppRecordRow[] {
  if (isTravelApplicationId(applicationId)) return normalizeTravelRecordItems(items);
  if (isItsmApplicationId(applicationId)) return stampItsmRequesterNames(items);
  return items;
}

function normalizeRecordsResponse(applicationId: string, data: AppRecordsResponse): AppRecordsResponse {
  if ((!isTravelApplicationId(applicationId) && !isItsmApplicationId(applicationId)) || !data.items?.length) {
    return data;
  }
  return { ...data, items: normalizeRecordItems(applicationId, data.items) };
}

function writeRecordsCache(applicationId: string, queryKey: string, data: AppRecordsResponse) {
  try {
    const entry: AppRecordsCacheEntry = { ts: Date.now(), data };
    sessionStorage.setItem(recordsCacheKey(applicationId, queryKey), JSON.stringify(entry));
  } catch {
    /* ignore */
  }
}

export async function loadApplicationRecords(opts: {
  applicationId: string;
  environment: KissflowApplication['environment'] | string;
  entity?: string;
  status?: string;
  search?: string;
  assigned?: string;
  requester?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
  skipCache?: boolean;
  forceLive?: boolean;
}): Promise<{ ok: true; data: AppRecordsResponse; fromCache?: boolean } | { ok: false; error: string }> {
  if (!isBackendApiMode()) {
    return { ok: false, error: 'Backend API mode required' };
  }
  const appId = String(opts.applicationId || '').trim();
  const queryKey = buildRecordsQueryKey(opts);

  if (!opts.skipCache) {
    const cached = readRecordsCache(appId, queryKey);
    if (cached) return { ok: true, data: normalizeRecordsResponse(appId, cached), fromCache: true };
  }

  const params = new URLSearchParams();
  params.set('environment', toDbEnvironment(opts.environment));
  if (opts.entity && opts.entity !== 'all') params.set('entity', opts.entity);
  if (opts.status && opts.status !== 'all') params.set('status', opts.status);
  if (opts.search) params.set('search', opts.search);
  if (opts.assigned) params.set('assigned', opts.assigned);
  if (opts.requester) params.set('requester', opts.requester);
  if (opts.dateFrom) params.set('date_from', opts.dateFrom);
  if (opts.dateTo) params.set('date_to', opts.dateTo);
  if (opts.limit != null) params.set('limit', String(opts.limit));
  if (opts.offset != null) params.set('offset', String(opts.offset));
  if (opts.forceLive) params.set('force_live', '1');
  else params.set('mirror', '1');

  const path = `/dashboard/application/${encodeURIComponent(appId)}/records?${params.toString()}`;
  const result = await apiV1Fetch<AppRecordsResponse>(path, { cache: 'no-store' }, { timeoutMs: 25000 });
  if (!result.ok || !result.data) {
    return { ok: false, error: result.error || 'Failed to load records' };
  }
  writeRecordsCache(appId, queryKey, result.data);
  return { ok: true, data: normalizeRecordsResponse(appId, result.data) };
}

const INVENTORY_PAGE = 2000;

/** One-time full inventory for client-side dashboard filters (mirror/cache — not live Kissflow). */
export async function loadApplicationRecordInventory(opts: {
  applicationId: string;
  environment: KissflowApplication['environment'] | string;
  skipCache?: boolean;
  /** Prefer stale client cache even after STALE_MS. */
  preferStale?: boolean;
  /**
   * When true with a warm client cache: return stale rows immediately and refresh
   * mirror in the background (does not block the UI on network).
   */
  revalidate?: boolean;
  forceLive?: boolean;
  /** Called when a background revalidate finishes with newer rows. */
  onRevalidated?: (next: {
    items: AppRecordRow[];
    columns: AppRecordColumn[];
    dataSource?: string;
  }) => void;
}): Promise<
  | { ok: true; items: AppRecordRow[]; columns: AppRecordColumn[]; dataSource?: string; fromCache?: boolean }
  | { ok: false; error: string }
> {
  const appId = String(opts.applicationId || '').trim();
  const inventoryKey = buildRecordsQueryKey({
    environment: toDbEnvironment(opts.environment),
    limit: INVENTORY_PAGE,
    offset: 0,
  }) + '|inventory';

  const allowStale = opts.preferStale !== false;
  const cached = !opts.skipCache ? readRecordsCache(appId, inventoryKey, allowStale) : null;

  const fetchMirrorInventory = async (): Promise<
    | { ok: true; items: AppRecordRow[]; columns: AppRecordColumn[]; dataSource?: string }
    | { ok: false; error: string }
  > => {
    const params = new URLSearchParams();
    params.set('environment', toDbEnvironment(opts.environment));
    params.set('inventory', '1');
    // Live Get-all-items is Admin-only and slow — default mirror for fast landing.
    if (opts.forceLive) params.set('force_live', '1');
    else params.set('mirror', '1');

    const path = `/dashboard/application/${encodeURIComponent(appId)}/records?${params.toString()}`;
    const result = await apiV1Fetch<AppRecordsResponse>(path, { cache: 'no-store' }, { timeoutMs: 90000 });

    const all: AppRecordRow[] = [];
    let columns: AppRecordColumn[] = [];
    let dataSource: string | undefined;

    if (result.ok && result.data?.items) {
      all.push(...result.data.items);
      columns = result.data.columns || [];
      dataSource = result.data.data_source;
      const claimed = Number(result.data.inventory_summary?.total || result.data.total || all.length);
      let offset = all.length;
      while (offset < claimed) {
        const page = await loadApplicationRecords({
          applicationId: appId,
          environment: opts.environment,
          limit: INVENTORY_PAGE,
          offset,
          skipCache: true,
          forceLive: false,
        });
        if (!page.ok) break;
        columns = page.data.columns?.length ? page.data.columns : columns;
        dataSource = page.data.data_source || dataSource;
        const batch = page.data.items || [];
        if (!batch.length) break;
        const seen = new Set(all.map((r) => String(r.id || r.request_id)));
        let added = 0;
        for (const row of batch) {
          const id = String(row.id || row.request_id || '');
          if (!id || seen.has(id)) continue;
          seen.add(id);
          all.push(row);
          added += 1;
        }
        if (!added) break;
        offset = all.length;
      }
    } else {
      let offset = 0;
      let total = Infinity;
      while (offset < total) {
        const page = await loadApplicationRecords({
          applicationId: appId,
          environment: opts.environment,
          limit: INVENTORY_PAGE,
          offset,
          skipCache: true,
          forceLive: Boolean(opts.forceLive && offset === 0),
        });
        if (!page.ok) {
          if (all.length) break;
          return { ok: false, error: page.error };
        }
        columns = page.data.columns?.length ? page.data.columns : columns;
        dataSource = page.data.data_source;
        all.push(...(page.data.items || []));
        total = Number(page.data.total || all.length);
        offset += INVENTORY_PAGE;
        if (!page.data.items?.length) break;
      }
    }

    const payload: AppRecordsResponse = {
      application_id: appId,
      environment: toDbEnvironment(opts.environment),
      data_source: dataSource,
      total: all.length,
      limit: all.length,
      offset: 0,
      columns,
      items: all,
    };
    writeRecordsCache(appId, inventoryKey, payload);
    return {
      ok: true,
      items: normalizeRecordItems(appId, all),
      columns,
      dataSource,
    };
  };

  if (cached?.items?.length) {
    if (opts.revalidate) {
      void fetchMirrorInventory()
        .then((fresh) => {
          if (fresh.ok) opts.onRevalidated?.(fresh);
        })
        .catch(() => undefined);
    }
    return {
      ok: true,
      items: normalizeRecordItems(appId, cached.items),
      columns: cached.columns || [],
      dataSource: cached.data_source,
      fromCache: true,
    };
  }

  const fresh = await fetchMirrorInventory();
  if (!fresh.ok && cached?.items?.length) {
    return {
      ok: true,
      items: normalizeRecordItems(appId, cached.items),
      columns: cached.columns || [],
      dataSource: cached.data_source,
      fromCache: true,
    };
  }
  return fresh;
}
