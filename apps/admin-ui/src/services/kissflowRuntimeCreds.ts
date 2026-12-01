/**
 * Session-scoped Kissflow credentials for Access inventory.
 * Lets you paste Key ID + Secret in the UI without restarting Vite.
 * Never persisted to disk / localStorage.
 */
import type { KissflowApplication } from '@/mocks/applications';
import { REFEX_ENV_CONFIG } from '@/seeds/refexAppCatalog';

const STORAGE_KEY = 'ne_kissflow_runtime_creds_v1';

export type KissflowRuntimeCreds = {
  accountId: string;
  accessKeyId: string;
  accessKeySecret: string;
  subdomain: string;
  environment: 'Development' | 'Production';
};

function emptyCreds(environment: 'Development' | 'Production' = 'Production'): KissflowRuntimeCreds {
  const env = REFEX_ENV_CONFIG[environment];
  return {
    accountId: env.accountId || '',
    accessKeyId: '',
    accessKeySecret: '',
    subdomain: env.subdomain || (environment === 'Production' ? 'refexgroup' : 'development-refexgroup'),
    environment,
  };
}

export function readRuntimeCreds(): KissflowRuntimeCreds {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyCreds();
    const parsed = JSON.parse(raw) as Partial<KissflowRuntimeCreds>;
    const environment = parsed.environment === 'Development' ? 'Development' : 'Production';
    const base = emptyCreds(environment);
    return {
      ...base,
      accountId: String(parsed.accountId || base.accountId).trim(),
      accessKeyId: String(parsed.accessKeyId || '').trim(),
      accessKeySecret: String(parsed.accessKeySecret || '').trim(),
      subdomain: String(parsed.subdomain || base.subdomain).trim(),
      environment,
    };
  } catch {
    return emptyCreds();
  }
}

export function writeRuntimeCreds(creds: KissflowRuntimeCreds): void {
  const environment = creds.environment === 'Development' ? 'Development' : 'Production';
  const base = emptyCreds(environment);
  const next: KissflowRuntimeCreds = {
    accountId: String(creds.accountId || base.accountId).trim(),
    accessKeyId: String(creds.accessKeyId || '').trim(),
    accessKeySecret: String(creds.accessKeySecret || '').trim(),
    subdomain: String(creds.subdomain || base.subdomain).trim(),
    environment,
  };
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
}

export function clearRuntimeCreds(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}

export function envCredsPresent(environment: 'Development' | 'Production' = 'Production'): boolean {
  const env = REFEX_ENV_CONFIG[environment];
  return Boolean(env.accessKeyId && env.accessKeySecret);
}

export function hasUsableKissflowCreds(
  app?: KissflowApplication | null,
  runtime?: KissflowRuntimeCreds | null,
): boolean {
  const rt = runtime || readRuntimeCreds();
  if (rt.accessKeyId && rt.accessKeySecret && rt.accountId) return true;
  if (app?.accessKeyId && app?.accessKeySecret && app?.accountId) return true;
  const environment = (app?.environment === 'Development' ? 'Development' : 'Production') as
    | 'Development'
    | 'Production';
  return envCredsPresent(environment);
}

/** Merge session / env credentials onto an application for Kissflow calls. */
export function withRuntimeKissflowCreds(app: KissflowApplication): KissflowApplication {
  const runtime = readRuntimeCreds();
  const environment = (app.environment === 'Development' ? 'Development' : 'Production') as
    | 'Development'
    | 'Production';
  const env = REFEX_ENV_CONFIG[environment];

  const accessKeyId =
    runtime.accessKeyId || app.accessKeyId || env.accessKeyId || '';
  const accessKeySecret =
    runtime.accessKeySecret || app.accessKeySecret || env.accessKeySecret || '';
  const accountId = runtime.accountId || app.accountId || env.accountId || '';
  const subdomain = runtime.subdomain || app.subdomain || env.subdomain || '';

  return {
    ...app,
    accountId,
    subdomain,
    accessKeyId,
    accessKeySecret,
    connected: Boolean(accessKeyId && accessKeySecret && accountId),
  };
}
