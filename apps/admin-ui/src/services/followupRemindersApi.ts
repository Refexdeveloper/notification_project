import { apiV1Fetch } from './backendApi';

export type FollowupField = {
  id?: string;
  name: string;
  label?: string;
  type?: string;
  sample?: string | null;
};

export type FollowupConfig = {
  config_id?: string;
  environment: string;
  application_id: string;
  process_id?: string | null;
  enabled: boolean;
  datetime_field: string;
  recipient_field: string;
  title_field: string;
  status_field: string;
  reminder_minutes: number;
  upcoming_enabled: boolean;
  digest_enabled: boolean;
  digest_hour: number;
  digest_minute: number;
  timezone: string;
  skip_closed: boolean;
};

export type FollowupItem = {
  instance_id: string;
  title: string;
  customer?: string;
  lead_stage?: string;
  request_id: string;
  status: string;
  recipient_email: string;
  followup_at: string | null;
  followup_label: string;
  reason?: string;
};

export async function loadFollowupFields(environment: string, applicationId: string, processId?: string) {
  const qs = processId ? `?process_id=${encodeURIComponent(processId)}` : '';
  return apiV1Fetch<{
    process_id: string;
    processes: Array<{ process_id: string; process_name: string }>;
    fields: FollowupField[];
    source: string;
    suggested: Partial<FollowupConfig>;
  }>(`/followup-reminders/${encodeURIComponent(environment)}/${encodeURIComponent(applicationId)}/fields${qs}`, {}, { timeoutMs: 180000 });
}

export async function loadFollowupConfig(environment: string, applicationId: string) {
  return apiV1Fetch<{ config: FollowupConfig }>(
    `/followup-reminders/${encodeURIComponent(environment)}/${encodeURIComponent(applicationId)}`,
    {},
    { timeoutMs: 25000 },
  );
}

export async function saveFollowupConfig(environment: string, applicationId: string, config: Partial<FollowupConfig>) {
  return apiV1Fetch<{ config: FollowupConfig }>(
    `/followup-reminders/${encodeURIComponent(environment)}/${encodeURIComponent(applicationId)}`,
    { method: 'PUT', body: JSON.stringify(config) },
  );
}

export async function previewFollowups(environment: string, applicationId: string, config: Partial<FollowupConfig>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(config)) {
    if (value != null && String(value) !== '') params.set(key, String(value));
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  return apiV1Fetch<{
    source: string;
    record_count: number;
    mapped_count: number;
    upcoming: FollowupItem[];
    today: FollowupItem[];
    skipped: FollowupItem[];
  }>(`/followup-reminders/${encodeURIComponent(environment)}/${encodeURIComponent(applicationId)}/preview${qs}`, {}, { timeoutMs: 180000 });
}

export type FollowupSendResult = {
  kind: string;
  recipient: string;
  intended_recipient?: string;
  instance_id?: string;
  title?: string;
  status: string;
  error?: string | null;
  reason?: string | null;
  subject?: string;
  count?: number;
};

export type FollowupSendLog = {
  send_id: string;
  kind: string;
  instance_id: string;
  recipient_email: string;
  intended_recipient?: string | null;
  subject: string;
  status: string;
  error_message?: string | null;
  trigger_source?: string | null;
  sent_at: string;
};

export async function runFollowupReminders(
  environment: string,
  applicationId: string,
  body: { kind?: string; test_recipient?: string; force?: boolean },
) {
  return apiV1Fetch<{
    results: FollowupSendResult[];
    summary?: { attempted: number; sent: number; failed: number; skipped: number };
  }>(
    `/followup-reminders/${encodeURIComponent(environment)}/${encodeURIComponent(applicationId)}/run`,
    { method: 'POST', body: JSON.stringify(body) },
    { timeoutMs: 180000 },
  );
}

export async function syncFollowupLeads(environment: string, applicationId: string, processId?: string) {
  return apiV1Fetch<{
    source: string;
    total_count: number;
    rgml_count: number;
    record_count: number;
    mapped_count: number;
    upcoming: FollowupItem[];
    today: FollowupItem[];
  }>(
    `/followup-reminders/${encodeURIComponent(environment)}/${encodeURIComponent(applicationId)}/sync`,
    { method: 'POST', body: JSON.stringify({ process_id: processId || '' }) },
    { timeoutMs: 180000 },
  );
}

export async function sendMockFollowupMail(environment: string, applicationId: string, to: string) {
  return apiV1Fetch<{
    to: string;
    subject: string;
    html?: string;
    text?: string;
    item_count: number;
    used_sample?: boolean;
    source?: string;
    status: string;
    reason?: string | null;
  }>(
    `/followup-reminders/${encodeURIComponent(environment)}/${encodeURIComponent(applicationId)}/mock-mail`,
    { method: 'POST', body: JSON.stringify({ to }) },
    { timeoutMs: 180000 },
  );
}

export async function loadFollowupHistory(environment?: string, applicationId?: string) {
  const params = new URLSearchParams();
  if (environment) params.set('environment', environment);
  if (applicationId) params.set('application_id', applicationId);
  params.set('limit', '100');
  const qs = params.toString() ? `?${params.toString()}` : '';
  return apiV1Fetch<{ items: FollowupSendLog[] }>(`/followup-reminders/history${qs}`, {}, { timeoutMs: 25000 });
}
