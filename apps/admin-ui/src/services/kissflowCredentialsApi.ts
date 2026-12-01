import { apiV1Fetch, isBackendApiMode } from '@/services/backendApi';
import type { KissflowRuntimeCreds } from '@/services/kissflowRuntimeCreds';

export type KissflowCredentialsStatus = {
  configured: boolean;
  environment: string;
  kissflow_account_id: string;
  subdomain: string;
  access_key_id: string;
  access_key_secret?: string;
  access_key_secret_masked?: string;
  note?: string;
  warning?: string;
  error?: string;
};

function toApiEnvironment(environment: KissflowRuntimeCreds['environment']): string {
  return environment === 'Development' ? 'development' : 'production';
}

export async function loadKissflowCredentialsFromBackend(
  environment: KissflowRuntimeCreds['environment'] = 'Production',
): Promise<KissflowCredentialsStatus | null> {
  if (!isBackendApiMode()) return null;
  const res = await apiV1Fetch<KissflowCredentialsStatus>(
    `/settings/kissflow?environment=${encodeURIComponent(toApiEnvironment(environment))}`,
    { cache: 'no-store' },
  );
  if (!res.ok || !res.data) {
    return {
      configured: false,
      environment: toApiEnvironment(environment),
      kissflow_account_id: '',
      subdomain: '',
      access_key_id: '',
      error: res.error || 'Failed to load Kissflow credentials',
    };
  }
  return res.data;
}

export async function saveKissflowCredentialsToBackend(
  creds: KissflowRuntimeCreds,
): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; code?: string }> {
  if (!isBackendApiMode()) {
    return { ok: false, error: 'Backend API mode required to store credentials in the database' };
  }
  const res = await apiV1Fetch<Record<string, unknown>>('/settings/kissflow', {
    method: 'PUT',
    body: JSON.stringify({
      environment: toApiEnvironment(creds.environment),
      kissflow_account_id: creds.accountId,
      subdomain: creds.subdomain,
      access_key_id: creds.accessKeyId,
      access_key_secret: creds.accessKeySecret,
    }),
  });
  if (!res.ok) {
    return {
      ok: false,
      error: res.error || 'Failed to save Kissflow credentials',
      code: res.errorCode,
    };
  }
  return { ok: true, data: res.data || undefined };
}
