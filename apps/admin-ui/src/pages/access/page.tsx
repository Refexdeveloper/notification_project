import { useEffect, useMemo, useState } from 'react';
import { KeyRound, Shield } from 'lucide-react';
import Layout from '@/components/feature/Layout';
import AccessTab from '@/pages/applications/detail/components/AccessTab';
import { Button } from '@/components/ui/Button';
import { isBackendApiMode } from '@/services/backendApi';
import {
  loadApplicationsFromBackend,
  readCachedApplicationByRouteId,
  stubCatalogApplications,
} from '@/services/applicationsApi';
import { getApplications } from '@/mocks/applications';
import type { KissflowApplication } from '@/mocks/applications';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  clearRuntimeCreds,
  envCredsPresent,
  hasUsableKissflowCreds,
  readRuntimeCreds,
  writeRuntimeCreds,
  type KissflowRuntimeCreds,
} from '@/services/kissflowRuntimeCreds';
import {
  loadKissflowCredentialsFromBackend,
  saveKissflowCredentialsToBackend,
} from '@/services/kissflowCredentialsApi';

export default function AccessPage() {
  const backendMode = isBackendApiMode();
  const [apps, setApps] = useState<KissflowApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState('');
  const [appsWarning, setAppsWarning] = useState<string | null>(null);
  const [creds, setCreds] = useState<KissflowRuntimeCreds>(() => readRuntimeCreds());
  const [credsNonce, setCredsNonce] = useState(0);
  const [credsSaved, setCredsSaved] = useState(false);
  const [credsSaving, setCredsSaving] = useState(false);
  const [credsPersistMsg, setCredsPersistMsg] = useState<string | null>(null);
  const [credsPersistError, setCredsPersistError] = useState<string | null>(null);
  const [dbConfigured, setDbConfigured] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    if (!backendMode) {
      const local = getApplications();
      const list = local.length ? local : stubCatalogApplications();
      if (!cancelled) {
        setApps(list);
        setSelectedId((prev) => prev || list[0]?.id || '');
        setAppsWarning(local.length ? null : 'Using catalog apps (prototype mode).');
        setLoading(false);
      }
      return () => {
        cancelled = true;
      };
    }

    Promise.all([
      loadApplicationsFromBackend(),
      loadKissflowCredentialsFromBackend(readRuntimeCreds().environment),
    ]).then(([result, stored]) => {
      if (cancelled) return;
      let list = result.applications || [];
      if (!list.length) {
        list = stubCatalogApplications();
      }
      setApps(list);
      setAppsWarning(result.warning || (result.source === 'local' ? 'Using catalog apps.' : null));
      setSelectedId((prev) => {
        if (prev && list.some((a) => a.id === prev)) return prev;
        return list[0]?.id || '';
      });

      if (stored?.configured && stored.access_key_id && stored.access_key_secret) {
        setDbConfigured(true);
        const next: KissflowRuntimeCreds = {
          accountId: stored.kissflow_account_id || '',
          accessKeyId: stored.access_key_id,
          accessKeySecret: stored.access_key_secret,
          subdomain: stored.subdomain || 'refexgroup',
          environment: stored.environment === 'development' ? 'Development' : 'Production',
        };
        writeRuntimeCreds(next);
        setCreds(next);
        setCredsPersistMsg('Loaded Kissflow API credentials from database.');
        setCredsNonce((n) => n + 1);
      } else if (stored?.error) {
        setDbConfigured(false);
        if (/DATABASE_NOT_CONFIGURED|SCHEMA_NOT_MIGRATED/i.test(stored.error)) {
          setCredsPersistError(
            `${stored.error} Session-only save still works until Postgres is available.`,
          );
        }
      }

      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [backendMode]);

  const selectedApp = useMemo(() => {
    if (!selectedId) return undefined;
    const fromList = apps.find((a) => a.id === selectedId);
    if (fromList) return fromList;
    return readCachedApplicationByRouteId(selectedId) || undefined;
  }, [apps, selectedId]);

  const ready = hasUsableKissflowCreds(selectedApp, creds) || envCredsPresent(creds.environment);

  const saveCreds = async () => {
    setCredsSaving(true);
    setCredsPersistError(null);
    setCredsPersistMsg(null);
    writeRuntimeCreds(creds);
    setCreds(readRuntimeCreds());

    const persisted = await saveKissflowCredentialsToBackend(creds);
    if (persisted.ok) {
      setDbConfigured(true);
      setCredsSaved(true);
      setCredsPersistMsg('Saved to PostgreSQL. Credentials will reload on next visit.');
      setCredsNonce((n) => n + 1);
      window.setTimeout(() => setCredsSaved(false), 2500);
    } else {
      setDbConfigured(false);
      setCredsSaved(true);
      setCredsPersistError(
        persisted.error ||
          'Could not store in database. Kept in this browser session only for now.',
      );
      setCredsNonce((n) => n + 1);
      window.setTimeout(() => setCredsSaved(false), 2500);
    }
    setCredsSaving(false);
  };

  const clearCreds = () => {
    clearRuntimeCreds();
    setCreds(readRuntimeCreds());
    setCredsNonce((n) => n + 1);
    setCredsPersistMsg(null);
    setCredsPersistError(null);
  };

  return (
    <Layout breadcrumbs={[{ label: 'Home', path: '/applications' }, { label: 'Access' }]}>
      <div className="space-y-4">
        <div className="overflow-hidden rounded-3xl bg-[#EEF3FF] px-5 py-5 text-slate-800 shadow-[0_2px_8px_rgba(40,60,90,0.04)] ring-1 ring-[#D7E2EF]">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white ring-1 ring-[#D7E2EF]">
                <Shield className="h-5 w-5 text-[#3977BE]" />
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#3977BE]/80">
                  Workspace
                </p>
                <h1 className="text-lg font-bold tracking-tight text-slate-900">Access</h1>
                <p className="mt-1 text-[13px] text-slate-600">
                  Paste Kissflow API details below (or set them in `.env.local`), pick an app, then
                  refresh inventory. Analysis only — no permission writes.
                </p>
              </div>
            </div>
            <div className="min-w-[220px]">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Application
              </label>
              <select
                className="h-10 w-full rounded-xl border border-[#D7E2EF] bg-white px-3 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-[#3977BE]/30"
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                disabled={loading || apps.length === 0}
              >
                {apps.length === 0 ? <option value="">No applications</option> : null}
                {apps.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.displayName || app.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {appsWarning ? (
            <p className="mt-3 text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {appsWarning}
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-[#d7e2ef] bg-white px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#0f6cbd]">
                <KeyRound className="h-3.5 w-3.5" />
                Kissflow API details
              </div>
              <p className="mt-1 text-[12.5px] text-slate-600">
                Required: Access Key ID + Secret. Account ID defaults to production. Save stores
                credentials in PostgreSQL (and session for immediate use).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <div
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${
                  ready
                    ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                    : 'bg-amber-50 text-amber-900 ring-amber-200'
                }`}
              >
                {ready ? 'Credentials ready' : 'Credentials missing'}
              </div>
              <div
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${
                  dbConfigured
                    ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                    : 'bg-slate-50 text-slate-600 ring-slate-200'
                }`}
              >
                {dbConfigured ? 'Stored in DB' : 'Not in DB yet'}
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Environment
              <select
                className="mt-1 h-10 w-full rounded-xl border border-[#D7E2EF] bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-800"
                value={creds.environment}
                onChange={(e) =>
                  setCreds((c) => ({
                    ...c,
                    environment: e.target.value === 'Development' ? 'Development' : 'Production',
                    subdomain:
                      e.target.value === 'Development' ? 'development-refexgroup' : 'refexgroup',
                  }))
                }
              >
                <option value="Production">Production (refexgroup)</option>
                <option value="Development">Development</option>
              </select>
            </label>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Account ID
              <input
                className="mt-1 h-10 w-full rounded-xl border border-[#D7E2EF] bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-800"
                value={creds.accountId}
                onChange={(e) => setCreds((c) => ({ ...c, accountId: e.target.value }))}
                placeholder="AcCMptlq60zH"
                autoComplete="off"
              />
            </label>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Access Key ID
              <input
                className="mt-1 h-10 w-full rounded-xl border border-[#D7E2EF] bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-800"
                value={creds.accessKeyId}
                onChange={(e) => setCreds((c) => ({ ...c, accessKeyId: e.target.value }))}
                placeholder="Paste Access Key ID"
                autoComplete="off"
              />
            </label>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Access Key Secret
              <input
                type="password"
                className="mt-1 h-10 w-full rounded-xl border border-[#D7E2EF] bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-800"
                value={creds.accessKeySecret}
                onChange={(e) => setCreds((c) => ({ ...c, accessKeySecret: e.target.value }))}
                placeholder="Paste Access Key Secret"
                autoComplete="off"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void saveCreds()} disabled={credsSaving}>
              {credsSaving ? 'Saving…' : 'Save to DB & use'}
            </Button>
            <Button size="sm" variant="secondary" onClick={clearCreds}>
              Clear session keys
            </Button>
            {credsSaved ? (
              <span className="text-[12px] font-medium text-emerald-700">
                Saved — inventory will reload with these keys.
              </span>
            ) : null}
          </div>
          {credsPersistMsg ? (
            <p className="mt-2 text-[12px] font-medium text-emerald-700">{credsPersistMsg}</p>
          ) : null}
          {credsPersistError ? (
            <p className="mt-2 text-[12px] font-medium text-amber-800">{credsPersistError}</p>
          ) : null}
          <p className="mt-2 text-[11px] text-slate-500">
            Production requires Postgres migration `004-kissflow-api-credentials.sql`. Secret Manager
            is updated best-effort as a secondary store.
          </p>
        </div>

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500">
            Loading applications…
          </div>
        ) : !selectedApp ? (
          <EmptyState
            variant="apps"
            title="No application selected"
            description="Catalog apps should appear even without Postgres. If empty, refresh the page."
            primaryLabel="Go to applications"
            onPrimary={() => {
              window.location.assign('/applications');
            }}
          />
        ) : (
          <AccessTab key={`${selectedApp.id}-${credsNonce}`} app={selectedApp} />
        )}
      </div>
    </Layout>
  );
}
