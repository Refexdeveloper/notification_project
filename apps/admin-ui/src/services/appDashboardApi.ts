import { apiV1Fetch, isBackendApiMode } from './backendApi';
import { friendlyApplicationName } from '@/lib/processLabels';
import { neCacheForEach, neCacheRead, neCacheRemove, neCacheWrite } from '@/lib/neLandingCache';
import type { PmSlaReport } from '@/lib/pmSla';

export type AppDashboardProcess = {
  process_id: string;
  process_name?: string;
  process_label?: string;
  sort_order?: number;
  total: number;
  pending: number;
  completed: number;
  closed?: number;
  rejected?: number;
  open_count?: number;
  in_progress?: number;
  amount_total?: number;
  amount_open?: number;
};

export type AppDashboardEntityRow = {
  entity_id: string;
  entity_label: string;
  total: number;
  open: number;
  closed: number;
  rejected: number;
  closure_ratio?: number;
};

export type AppDashboardBreakdown = {
  name: string;
  count: number;
  open?: number;
  closed?: number;
  rejected?: number;
};

export type AppDashboardUser = {
  user_id?: string;
  user_name: string;
  email?: string;
  company?: string | null;
  company_key?: string | null;
  is_active?: boolean;
  active_status?: string | null;
  total: number;
  pending?: number;
  completed?: number;
  open?: number;
  closed?: number;
  rejected?: number;
  last_sign_in?: string | null;
  ever_logged_in?: boolean;
};

export type AppDashboardEntity = {
  id: string;
  label: string;
  count: number;
};

export type AppDashboardData = {
  environment: string;
  application_id: string;
  application_name: string;
  snapshot_at: string | null;
  data_source?: string;
  filters: {
    entity: string;
    user?: string;
    process_id: string;
    resource_type?: string;
    resource_id?: string;
    period: string;
    date_from?: string | null;
    date_to?: string | null;
    supports_entity_filter: boolean;
    supports_period_filter?: boolean;
    supports_resource_filter?: boolean;
  };
  entities?: AppDashboardEntity[];
  processes: Array<{ process_id: string; process_name: string }>;
  boards?: Array<{ board_id: string; board_name?: string; resource_type?: string }>;
  resource_options?: Array<{ resource_type: string; resource_id: string; resource_name: string }>;
  resources?: { processes: number; boards: number; dataforms: number; datasets: number };
  metrics: {
    total: number;
    pending: number;
    completed: number;
    closed?: number;
    rejected: number;
    open?: number;
    in_progress?: number;
    projects?: number;
    total_users?: number;
    signed_in_today?: number;
    sign_in_rate_overall?: number;
    sign_in_rate_today?: number;
    user_adoption_pct?: number;
    never_logged_in?: number;
    inactive_users?: number;
    amount_total?: number;
    amount_open?: number;
    status_model?: 'open_closed' | 'open_in_progress_closed';
    sla?: PmSlaReport;
  };
  amounts?: {
    total?: number;
    open?: number;
  };
  by_entity?: AppDashboardEntityRow[];
  by_process: AppDashboardProcess[];
  by_source?: AppDashboardBreakdown[];
  /** Unfiltered live source mix (ITSM). Falls back to by_source. */
  by_source_all?: AppDashboardBreakdown[];
  /** Opened-today source mix (ITSM email HTML right panel). */
  by_source_today?: AppDashboardBreakdown[];
  by_category?: AppDashboardBreakdown[];
  portfolio?: {
    projects_total: number;
    projects_open: number;
    projects_closed: number;
    tasks_total: number;
    tasks_open: number;
    tasks_closed: number;
    linked_tasks: number;
    individual_total: number;
    individual_open: number;
    individual_closed: number;
    subtasks_total: number;
    subtasks_open: number;
    subtasks_closed: number;
  };
  users: AppDashboardUser[];
  /** Kissflow APP_ROLE members — Users card / dropdown / MIS identity. */
  app_users?: AppDashboardUser[];
  board_filter_note?: string;
  report_layout?: {
    kind: string;
    rows: string[];
    note?: string;
    entity_reports?: string[];
    kpi_labels?: { total?: string; open?: string; closed?: string; rejected?: string };
  };
  generated_at?: string;
  warning?: string;
};

const APP_DASHBOARD_CACHE_PREFIX = 'ne_app_dashboard_v13';
/** Fresh cache — skip network on filter switch. */
const APP_DASHBOARD_CACHE_STALE_MS = 5 * 60 * 1000;
/** Stale-but-usable cache — instant paint while revalidating in embed. */
const APP_DASHBOARD_CACHE_MAX_MS = 30 * 60 * 1000;

type AppDashboardCacheEntry = {
  ts: number;
  data: AppDashboardData;
};

function decorateAppDashboard(data: AppDashboardData): AppDashboardData {
  return {
    ...data,
    application_name: friendlyApplicationName(data.application_id, data.application_name),
  };
}

function appDashboardCacheKey(applicationId: string, queryKey: string) {
  return `${APP_DASHBOARD_CACHE_PREFIX}:${applicationId}:${queryKey}`;
}

function buildQueryKey(opts: {
  environment?: string;
  entity?: string;
  user?: string;
  processId?: string;
  resourceType?: string;
  resourceId?: string;
  period?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  return [
    opts.environment || 'production',
    opts.entity || 'all',
    opts.user || 'all',
    opts.resourceType || 'all',
    opts.resourceId || opts.processId || 'all',
    opts.period || 'all',
    opts.dateFrom || '',
    opts.dateTo || '',
  ].join('|');
}

export function appDashboardQueryKey(opts: {
  environment?: string;
  entity?: string;
  user?: string;
  processId?: string;
  resourceType?: string;
  resourceId?: string;
  period?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  return buildQueryKey(opts);
}

export function readAppDashboardCacheEntry(
  applicationId: string,
  queryKey: string,
): AppDashboardCacheEntry | null {
  try {
    const raw = sessionStorage.getItem(appDashboardCacheKey(applicationId, queryKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppDashboardCacheEntry;
    if (!parsed?.data?.application_id) {
      sessionStorage.removeItem(appDashboardCacheKey(applicationId, queryKey));
      return null;
    }
    if (Date.now() - parsed.ts > APP_DASHBOARD_CACHE_MAX_MS) {
      sessionStorage.removeItem(appDashboardCacheKey(applicationId, queryKey));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isAppDashboardCacheFresh(
  applicationId: string,
  queryKey: string,
  maxAgeMs = APP_DASHBOARD_CACHE_STALE_MS,
): boolean {
  const entry = readAppDashboardCacheEntry(applicationId, queryKey);
  return Boolean(entry && Date.now() - entry.ts <= maxAgeMs);
}

/** Soft paint — newest cached dashboard for this app (any filter combo, up to 30 min). */
export function readAppDashboardCacheSoft(applicationId: string): AppDashboardData | null {
  try {
    const prefix = `${APP_DASHBOARD_CACHE_PREFIX}:${applicationId}:`;
    let best: AppDashboardCacheEntry | null = null;
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const raw = sessionStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as AppDashboardCacheEntry;
      if (!parsed?.data?.application_id) continue;
      if (Date.now() - parsed.ts > APP_DASHBOARD_CACHE_MAX_MS) continue;
      if (!best || parsed.ts > best.ts) best = parsed;
    }
    return best?.data ?? null;
  } catch {
    return null;
  }
}

export function readAppDashboardCache(
  applicationId: string,
  queryKey: string,
  opts?: { allowStale?: boolean },
): AppDashboardData | null {
  const entry = readAppDashboardCacheEntry(applicationId, queryKey);
  if (!entry) return null;
  const age = Date.now() - entry.ts;
  if (!opts?.allowStale && age > APP_DASHBOARD_CACHE_STALE_MS) return null;
  return entry.data;
}

function writeAppDashboardCache(applicationId: string, queryKey: string, data: AppDashboardData) {
  try {
    const entry: AppDashboardCacheEntry = { ts: Date.now(), data };
    sessionStorage.setItem(appDashboardCacheKey(applicationId, queryKey), JSON.stringify(entry));
  } catch {
    /* ignore quota / private mode */
  }
}

export async function loadApplicationDashboard(opts: {
  applicationId: string;
  environment?: 'production' | 'development';
  entity?: string;
  user?: string;
  processId?: string;
  resourceType?: string;
  resourceId?: string;
  period?: string;
  dateFrom?: string;
  dateTo?: string;
  skipCache?: boolean;
  /** Use GCP engagement_cache fast path (default true). Set false with full=1 for heavy SQL. */
  preferCache?: boolean;
}): Promise<{ data: AppDashboardData; fromCache?: boolean }> {
  if (!isBackendApiMode()) {
    throw new Error('Backend API mode is required for the live application dashboard.');
  }

  const queryKey = buildQueryKey(opts);
  if (!opts.skipCache) {
    const cached = readAppDashboardCache(opts.applicationId, queryKey);
    if (cached) {
      return { data: decorateAppDashboard(cached), fromCache: true };
    }
  }

  const params = new URLSearchParams();
  params.set('environment', opts.environment || 'production');
  // All dashboard GETs read kissflow_mirror (Admin + Analytics + CEO). Live is POST /refresh only.
  params.set('mirror', '1');
  try {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const emb = String(sp.get('embed') || '').toLowerCase();
      if (emb === '1' || emb === 'true' || emb === 'yes') {
        params.set('embed', '1');
      }
    }
  } catch {
    /* ignore */
  }
  if (opts.entity && opts.entity !== 'all') params.set('entity', opts.entity);
  if (opts.user && opts.user !== 'all') params.set('user', opts.user);
  if (opts.resourceType && opts.resourceType !== 'all' && opts.resourceId && opts.resourceId !== 'all') {
    params.set('resource_type', opts.resourceType);
    params.set('resource_id', opts.resourceId);
  } else if (opts.processId && opts.processId !== 'all') {
    params.set('process_id', opts.processId);
  }
  if (opts.period && opts.period !== 'all') params.set('period', opts.period);
  if (opts.dateFrom) params.set('date_from', opts.dateFrom);
  if (opts.dateTo) params.set('date_to', opts.dateTo);
  if (opts.preferCache === false) params.set('fast', '0');
  else {
    params.set('fast', '1');
    params.set('stale', '1');
  }

  const path = `/dashboard/application/${encodeURIComponent(opts.applicationId)}?${params.toString()}`;
  const useCachePath = opts.preferCache !== false;
  const slowApp = /solar|technician_reimbursement|reinvestment|IT_Service_Management|itsm|tech.?help|Project_Management|project_tracker|EMS_|Expense_and_Travel/i.test(
    String(opts.applicationId || ''),
  );
  // GCP ITSM/PM/EMS rebuilds often take 45–140s; match Vite proxyTimeout (180s).
  const timeoutMs = useCachePath ? (slowApp ? 180000 : 60000) : 180000;
  const res = await apiV1Fetch<AppDashboardData>(path, { cache: 'no-store' }, { timeoutMs });

  if (!res.ok || !res.data) {
    throw new Error(res.error || `Dashboard failed (${res.status || 'network'})`);
  }

  writeAppDashboardCache(opts.applicationId, queryKey, decorateAppDashboard(res.data));
  return { data: decorateAppDashboard(res.data) };
}

export async function refreshApplicationDashboardLive(opts: {
  applicationId: string;
  environment?: 'production' | 'development';
}): Promise<AppDashboardData> {
  const params = new URLSearchParams({
    environment: opts.environment || 'production',
    application_id: opts.applicationId,
  });
  const res = await apiV1Fetch<{ application_dashboard?: AppDashboardData; warnings?: string[] }>(
    `/dashboard/refresh?${params.toString()}`,
    { method: 'POST', body: '{}', cache: 'no-store' },
    { timeoutMs: 25000 },
  );
  if (!res.ok || !res.data?.application_dashboard) {
    throw new Error(res.error || 'Live refresh failed');
  }
  const data = decorateAppDashboard(res.data.application_dashboard);
  writeAppDashboardCache(
    opts.applicationId,
    buildQueryKey({
      environment: opts.environment,
      entity: 'all',
      processId: 'all',
      period: 'all',
    }),
    data,
  );
  writeAppDashboardCache(
    opts.applicationId,
    buildQueryKey({
      environment: opts.environment,
      entity: 'all',
      processId: 'all',
      period: 'fy',
    }),
    data,
  );
  return data;
}

function sameApplicationId(left: string, right: string): boolean {
  const norm = (value: string) => String(value || '').trim().replace(/^(production|development)-/i, '');
  const a = norm(left);
  const b = norm(right);
  return Boolean(a) && a === b;
}

/** Expense Management role list — one row per user id, same 108 as workspace Total users. */
export async function loadApplicationRoleUsers(opts: {
  applicationId: string;
  environment: 'production' | 'development' | string;
}): Promise<AppDashboardUser[]> {
  const environment = String(opts.environment || 'production').toLowerCase() === 'development'
    ? 'development'
    : 'production';
  const applicationId = String(opts.applicationId || '').trim().replace(/^(production|development)-/i, '');
  if (!applicationId) return [];
  const res = await apiV1Fetch<{
    items?: Array<{
      user_id: string;
      user_name: string;
      email?: string | null;
      last_sign_in?: string | null;
      ever_logged_in?: boolean;
    }>;
  }>(`/applications/${encodeURIComponent(applicationId)}/engagement?environment=${encodeURIComponent(environment)}`);
  if (!res.ok || !res.data?.items) return [];
  return res.data.items
    .map((u) => ({
      user_id: String(u.user_id || '').trim(),
      user_name: String(u.user_name || '').trim(),
      email: String(u.email || ''),
      last_sign_in: u.last_sign_in ?? null,
      ever_logged_in: u.ever_logged_in,
      open: 0,
      closed: 0,
      rejected: 0,
      total: 0,
    }))
    .filter((u) => u.user_id && u.user_name);
}

/** Engagement roster with the company stamp, for the overview Company filter. */
export async function loadDashboardRosterUsers(opts: {
  applicationId: string;
  environment: 'production' | 'development' | string;
}): Promise<AppDashboardUser[]> {
  const environment = String(opts.environment || 'production').toLowerCase() === 'development'
    ? 'development'
    : 'production';
  const applicationId = String(opts.applicationId || '').trim().replace(/^(production|development)-/i, '');
  if (!applicationId) return [];
  const res = await apiV1Fetch<{
    items?: Array<{
      user_id?: string;
      user_name?: string;
      email?: string | null;
      last_sign_in?: string | null;
      ever_logged_in?: boolean;
      company?: string | null;
      company_key?: string | null;
      source_payload?: { company?: string | null; company_key?: string | null };
    }>;
  }>(`/applications/${encodeURIComponent(applicationId)}/engagement?environment=${encodeURIComponent(environment)}`);
  if (!res.ok || !res.data?.items) return [];
  return res.data.items
    .map((user) => ({
      user_id: String(user.user_id || '').trim(),
      user_name: String(user.user_name || '').trim(),
      email: String(user.email || ''),
      company: String(user.company || user.source_payload?.company || '').trim() || null,
      company_key: String(user.company_key || user.source_payload?.company_key || '').trim() || null,
      last_sign_in: user.last_sign_in ?? null,
      ever_logged_in: user.ever_logged_in,
      open: 0,
      closed: 0,
      rejected: 0,
      total: 0,
    }))
    .filter((user) => user.user_id && user.user_name);
}

/** APP_ROLE members for one app — one row per user id (same basis as the 108 overview count). */
export async function loadApplicationAppUsers(opts: {
  applicationId: string;
  environment: 'production' | 'development';
}): Promise<AppDashboardUser[]> {
  const res = await apiV1Fetch<{
    items?: Array<{
      user_id: string;
      user_name: string;
      email?: string;
      last_sign_in?: string | null;
      ever_logged_in?: boolean;
      applications?: Array<{ application_id: string }>;
    }>;
  }>(`/users/management?environment=${encodeURIComponent(opts.environment)}`);
  if (!res.ok || !res.data?.items) return [];
  return res.data.items
    .filter((u) => (u.applications || []).some((a) => sameApplicationId(a.application_id, opts.applicationId)))
    .map((u) => ({
      user_id: u.user_id,
      user_name: u.user_name,
      email: u.email || '',
      last_sign_in: u.last_sign_in ?? null,
      ever_logged_in: u.ever_logged_in,
      open: 0,
      closed: 0,
      rejected: 0,
      total: 0,
    }));
}
