import { apiV1Fetch, isBackendApiMode } from '@/services/backendApi';

export type AccessCleanupSuggestion = {
  email: string;
  user: string;
  user_id?: string | null;
  applications: string[];
  roles: string[];
  status?: string;
  last_sign_in?: string | null;
  last_activity?: string | null;
  item_count: number;
  score: number;
  reasons: string[];
  rationale: string;
};

export type AccessCleanupPayload = {
  seat_target: number;
  activated_users: number;
  overage: number;
  recommendations_needed: number;
  suggestions: AccessCleanupSuggestion[];
  generated_at: string;
  ai_used?: boolean;
  warning?: string;
};

export async function fetchAccessCleanupSuggestions(opts: {
  environment?: string;
  applicationId?: string;
  applicationName?: string;
  ai?: boolean;
}): Promise<{ ok: true; data: AccessCleanupPayload } | { ok: false; error: string }> {
  if (!isBackendApiMode()) return { ok: false, error: 'Backend API mode required' };
  const params = new URLSearchParams({
    environment: opts.environment || 'production',
  });
  if (opts.applicationId) params.set('applicationId', opts.applicationId);
  if (opts.applicationName) params.set('applicationName', opts.applicationName);
  if (opts.ai) params.set('ai', '1');
  const res = await apiV1Fetch<AccessCleanupPayload>(
    `/access/cleanup/suggestions?${params.toString()}`,
    { cache: 'no-store' },
    { timeoutMs: 90000 },
  );
  if (!res.ok || !res.data) return { ok: false, error: res.error || 'Cleanup suggestions failed' };
  return { ok: true, data: res.data };
}

export async function deactivateAccessUser(opts: {
  environment?: string;
  userId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await apiV1Fetch(
    '/access/mutations/deactivate',
    {
      method: 'POST',
      body: JSON.stringify({
        environment: opts.environment || 'production',
        user_id: opts.userId,
        confirm: true,
      }),
    },
    { timeoutMs: 60000 },
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error || 'Deactivate failed' };
}

export async function createAccessGroup(opts: {
  environment?: string;
  name: string;
}): Promise<{ ok: boolean; groupId?: string | null; error?: string }> {
  const res = await apiV1Fetch<{ group_id?: string | null }>(
    '/access/mutations/create-group',
    {
      method: 'POST',
      body: JSON.stringify({
        environment: opts.environment || 'production',
        name: opts.name,
        confirm: true,
      }),
    },
    { timeoutMs: 60000 },
  );
  return res.ok
    ? { ok: true, groupId: res.data?.group_id }
    : { ok: false, error: res.error || 'Create group failed' };
}

export async function addAccessGroupMembers(opts: {
  environment?: string;
  groupId: string;
  userIds: string[];
}): Promise<{ ok: boolean; error?: string }> {
  const res = await apiV1Fetch(
    '/access/mutations/add-members',
    {
      method: 'POST',
      body: JSON.stringify({
        environment: opts.environment || 'production',
        group_id: opts.groupId,
        user_ids: opts.userIds,
        confirm: true,
      }),
    },
    { timeoutMs: 60000 },
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error || 'Add members failed' };
}

export async function removeAccessGroupMember(opts: {
  environment?: string;
  groupId: string;
  userId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await apiV1Fetch(
    '/access/mutations/remove-member',
    {
      method: 'POST',
      body: JSON.stringify({
        environment: opts.environment || 'production',
        group_id: opts.groupId,
        user_id: opts.userId,
        confirm: true,
      }),
    },
    { timeoutMs: 60000 },
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error || 'Remove member failed' };
}
