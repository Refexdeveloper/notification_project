import { apiV1Fetch, isBackendApiMode } from './backendApi';

export type DeployTarget = 'backend-api' | 'admin-ui' | 'schedule-runner' | 'backend-and-admin' | 'all';

export type DeployRequest = {
  id: string;
  target: DeployTarget | string;
  commit_sha: string;
  change_summary: string;
  reason: string;
  status: string;
  requested_by_email: string;
  requested_by_name: string;
  requested_at: string;
  reviewed_by_email?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  review_note?: string | null;
  cloud_build_id?: string | null;
  deploy_error?: string | null;
  deployed_at?: string | null;
};

export type DeployPreview = {
  full_sha: string;
  short_sha: string;
  message: string;
  files: string[];
};

export async function loadDeployRequests(): Promise<{ items: DeployRequest[]; error?: string }> {
  if (!isBackendApiMode()) return { items: [] };
  const res = await apiV1Fetch<{ items?: DeployRequest[] }>('/deploy-requests?limit=50');
  if (!res.ok || !res.data) return { items: [], error: res.error || 'Failed to load deploy requests' };
  return { items: res.data.items || [] };
}

export async function previewDeployCommit(commitSha = 'main'): Promise<{ preview?: DeployPreview; error?: string }> {
  const res = await apiV1Fetch<DeployPreview>(`/deploy-requests/preview?commit_sha=${encodeURIComponent(commitSha)}`);
  if (!res.ok || !res.data) return { error: res.error || 'Could not read that commit from main' };
  return { preview: res.data };
}

export async function createDeployRequest(body: {
  target: DeployTarget;
  commit_sha?: string;
  change_summary: string;
  reason?: string;
}): Promise<{ item?: DeployRequest; error?: string }> {
  const res = await apiV1Fetch<DeployRequest>('/deploy-requests', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.data) return { error: res.error || 'Could not create deploy request' };
  return { item: res.data };
}

export async function approveDeployRequest(id: string, reviewNote = ''): Promise<{ item?: DeployRequest; error?: string }> {
  const res = await apiV1Fetch<DeployRequest>(`/deploy-requests/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: JSON.stringify({ review_note: reviewNote }),
  }, { timeoutMs: 60000 });
  if (!res.ok || !res.data) return { error: res.error || 'Approve failed' };
  return { item: res.data };
}

export async function rejectDeployRequest(id: string, reviewNote = ''): Promise<{ item?: DeployRequest; error?: string }> {
  const res = await apiV1Fetch<DeployRequest>(`/deploy-requests/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: JSON.stringify({ review_note: reviewNote }),
  });
  if (!res.ok || !res.data) return { error: res.error || 'Reject failed' };
  return { item: res.data };
}
