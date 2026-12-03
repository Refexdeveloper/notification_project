import { apiV1Fetch, isBackendApiMode } from '@/services/backendApi';
import { getAccessToken } from '@/services/api';

export type CronDailyStatus = 'sent' | 'failed_to_send' | 'pending' | 'no_run';

export type CronControlItem = {
  id: string;
  name: string;
  application_id: string;
  application_name: string;
  process_id?: string | null;
  template_id?: string | null;
  template_name?: string | null;
  subject?: string | null;
  from_email?: string | null;
  cron_expression: string;
  timezone: string;
  is_active: boolean;
  status: 'active' | 'paused';
  legacy_scheduler_id?: string | null;
  recipients_to: string[];
  recipients_cc: string[];
  recipients_bcc: string[];
  day: string;
  daily_status: CronDailyStatus;
  daily_status_label: string;
  failure_reason?: string | null;
  mail_gate?: {
    allow_send: boolean;
    reason?: string | null;
    mirror_item_count: number;
    snapshot_item_count: number;
    checked_at?: string | null;
  } | null;
  today_run?: {
    report_run_id: string;
    status: string;
    error_message?: string | null;
    scheduled_at?: string | null;
    completed_at?: string | null;
  } | null;
  last_run?: {
    report_run_id: string;
    status: string;
    error_message?: string | null;
    scheduled_at?: string | null;
    completed_at?: string | null;
  } | null;
};

export type CronControlSummary = {
  total: number;
  active: number;
  paused: number;
  sent: number;
  failed_to_send: number;
  pending: number;
  no_run: number;
};

export type CronLogItem = {
  report_run_id: string;
  status: string;
  daily_status: CronDailyStatus;
  daily_status_label: string;
  error_message?: string | null;
  scheduled_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  application_id?: string;
  process_id?: string | null;
};

function resolveV1Url(path: string): string {
  const base = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '';
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (base) return `${base}${normalized}`;
  return `/api/v1${normalized}`;
}

export async function loadCronControl(options?: {
  environment?: string;
  day?: string;
  applicationId?: string;
  dailyStatus?: string;
}): Promise<{
  ok: boolean;
  items: CronControlItem[];
  summary: CronControlSummary | null;
  day: string;
  environment: string;
  error?: string;
}> {
  if (!isBackendApiMode()) {
    return {
      ok: false,
      items: [],
      summary: null,
      day: '',
      environment: 'production',
      error: 'Backend API mode is not enabled',
    };
  }

  const params = new URLSearchParams();
  params.set('environment', options?.environment || 'production');
  if (options?.day) params.set('day', options.day);
  if (options?.applicationId) params.set('application_id', options.applicationId);
  if (options?.dailyStatus && options.dailyStatus !== 'all') {
    params.set('daily_status', options.dailyStatus);
  }

  const res = await apiV1Fetch<{
    items: CronControlItem[];
    summary?: CronControlSummary;
    day?: string;
    environment?: string;
    warning?: string;
  }>(`/cron-control?${params.toString()}`);

  if (!res.ok) {
    return {
      ok: false,
      items: [],
      summary: null,
      day: options?.day || '',
      environment: options?.environment || 'production',
      error: res.error || 'Failed to load cron control',
    };
  }

  return {
    ok: true,
    items: res.data?.items || [],
    summary: res.data?.summary || null,
    day: res.data?.day || options?.day || '',
    environment: res.data?.environment || 'production',
    error: res.data?.warning,
  };
}

export async function updateCronControl(
  scheduleId: string,
  payload: {
    is_active?: boolean;
    recipients_to?: string[];
    recipients_cc?: string[];
    recipients_bcc?: string[];
  },
  environment = 'production',
): Promise<{ ok: boolean; item?: CronControlItem; error?: string; cloudWarning?: string }> {
  const res = await apiV1Fetch<{
    item: CronControlItem;
    cloud_scheduler?: { ok?: boolean; error?: string; skipped?: boolean; reason?: string };
  }>(`/cron-control/${encodeURIComponent(scheduleId)}?environment=${encodeURIComponent(environment)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });

  if (!res.ok || !res.data?.item) {
    return { ok: false, error: res.error || 'Failed to update schedule' };
  }

  const cloud = res.data.cloud_scheduler;
  const cloudWarning =
    cloud && cloud.ok === false
      ? cloud.error || cloud.reason || 'Cloud Scheduler sync warning'
      : undefined;

  return { ok: true, item: res.data.item, cloudWarning };
}

export async function runCronSchedule(
  scheduleId: string,
  options?: { testRecipient?: string; async?: boolean; environment?: string },
): Promise<{ ok: boolean; message?: string; logExcerpt?: string; error?: string }> {
  const environment = options?.environment || 'production';
  const res = await apiV1Fetch<{
    message?: string;
    log_excerpt?: string;
    status?: string;
    dispatched?: boolean;
  }>(
    `/cron-control/${encodeURIComponent(scheduleId)}/run?environment=${encodeURIComponent(environment)}`,
    {
      method: 'POST',
      body: JSON.stringify({
        test_recipient: options?.testRecipient || undefined,
        async: options?.async ?? true,
      }),
    },
    { timeoutMs: 600000 },
  );

  if (!res.ok) {
    return {
      ok: false,
      error: res.error || 'Run failed',
      logExcerpt: res.data?.log_excerpt,
    };
  }

  return {
    ok: true,
    message: res.data?.message || 'Run queued',
    logExcerpt: res.data?.log_excerpt,
  };
}

export async function loadCronLogs(
  scheduleId: string,
  environment = 'production',
): Promise<{ ok: boolean; items: CronLogItem[]; error?: string }> {
  const res = await apiV1Fetch<{ items: CronLogItem[] }>(
    `/cron-control/${encodeURIComponent(scheduleId)}/logs?environment=${encodeURIComponent(environment)}&limit=40`,
  );
  if (!res.ok) {
    return { ok: false, items: [], error: res.error || 'Failed to load logs' };
  }
  return { ok: true, items: res.data?.items || [] };
}

export async function syncCronCloud(environment = 'production'): Promise<{
  ok: boolean;
  synced?: number;
  failed?: number;
  error?: string;
}> {
  const res = await apiV1Fetch<{ synced?: number; failed?: number }>(
    `/cron-control/sync-cloud?environment=${encodeURIComponent(environment)}`,
    { method: 'POST', body: JSON.stringify({ environment }) },
    { timeoutMs: 120000 },
  );
  if (!res.ok) {
    return { ok: false, error: res.error || 'Cloud sync failed' };
  }
  return {
    ok: true,
    synced: res.data?.synced ?? 0,
    failed: res.data?.failed ?? 0,
  };
}

export async function downloadCronDailyReport(options?: {
  day?: string;
  environment?: string;
  failuresOnly?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  if (!isBackendApiMode()) {
    return { ok: false, error: 'Backend API mode is not enabled' };
  }

  const params = new URLSearchParams();
  params.set('environment', options?.environment || 'production');
  params.set('format', 'csv');
  if (options?.day) params.set('day', options.day);
  if (options?.failuresOnly) params.set('failures_only', '1');

  try {
    const headers: Record<string, string> = {
      Accept: 'text/csv',
      'X-Correlation-Id': crypto.randomUUID(),
    };
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(resolveV1Url(`/cron-control/daily-report?${params.toString()}`), {
      credentials: 'include',
      headers,
    });

    if (!res.ok) {
      const text = await res.text();
      return { ok: false, error: text.slice(0, 300) || `Download failed (${res.status})` };
    }

    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename="([^"]+)"/i.exec(disposition);
    const filename =
      match?.[1]
      || (options?.failuresOnly
        ? `cron-failures-${options?.day || 'today'}.csv`
        : `cron-daily-status-${options?.day || 'today'}.csv`);

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Download failed' };
  }
}
