import { apiV1Fetch, isBackendApiMode } from './backendApi';

export type MigrationItem = {
  id: string;
  filename: string;
  applied?: boolean;
  status?: string;
};

export type MigrationStatus = {
  pending: MigrationItem[];
  applied: MigrationItem[];
  pending_count: number;
  applied_count: number;
  ran?: MigrationItem[];
  ran_count?: number;
};

export async function loadMigrationStatus(): Promise<{
  status: MigrationStatus | null;
  error?: string;
}> {
  if (!isBackendApiMode()) {
    return { status: null, error: 'Backend API mode is not enabled' };
  }
  const res = await apiV1Fetch<MigrationStatus>('/settings/migrations');
  if (!res.ok || !res.data) {
    return { status: null, error: res.error || 'Failed to load migration status' };
  }
  return { status: res.data };
}

export async function runPendingMigrations(): Promise<{
  ok: boolean;
  status?: MigrationStatus;
  error?: string;
}> {
  if (!isBackendApiMode()) {
    return { ok: false, error: 'Backend API mode is not enabled' };
  }
  const res = await apiV1Fetch<MigrationStatus>(
    '/settings/migrations/run',
    { method: 'POST', body: JSON.stringify({}) },
    { timeoutMs: 180000 },
  );
  if (!res.ok || !res.data) {
    return { ok: false, error: res.error || 'Failed to run pending migrations' };
  }
  return { ok: true, status: res.data };
}
