import { useEffect, useState } from 'react';
import { Contact } from 'lucide-react';
import Layout from '@/components/feature/Layout';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { useAuth } from '@/hooks/AuthContext';
import { apiV1Fetch, isBackendApiMode } from '@/services/backendApi';

type Config = {
  userMasterBaseUrl: string;
  userMasterTokenMasked: string;
  hasUserMasterToken: boolean;
  kissflowKeyId: string;
  kissflowKeySecretMasked: string;
  hasKissflowOverride: boolean;
  datasetId: string;
  dailyEnabled: boolean;
  source?: string;
};

type RunRow = {
  id: string;
  trigger_source: string;
  status: string;
  started_at: string;
  source_users: number;
  created_rows: number;
  updated_rows: number;
  skipped_rows: number;
  failed_rows: number;
  message?: string | null;
};

type Preview = {
  sourceUsers: number;
  kissflowRows: number;
  wouldCreate: number;
  wouldUpdate: number;
  skipped: number;
  duplicatesRemoved?: number;
  kissflowDuplicateRows?: number;
  nextUniqueId: string;
  kissflowCredentialSource: string;
  datasetId: string;
};

export default function RefexoneUserListPage() {
  const { user } = useAuth();
  const isAdmin = String(user?.role || '').toUpperCase() === 'ADMIN';
  const backendMode = isBackendApiMode();
  const [config, setConfig] = useState<Config | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [token, setToken] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://refexone.com');
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [dailyEnabled, setDailyEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    const result = await apiV1Fetch<{ config: Config; runs: RunRow[] }>('/refexone-user-list/status');
    setLoading(false);
    if (!result.ok || !result.data?.config) {
      setError(result.error || 'Could not load RefexOne user list status');
      return;
    }
    setConfig(result.data.config);
    setRuns(result.data.runs || []);
    setBaseUrl(result.data.config.userMasterBaseUrl || 'https://refexone.com');
    setKeyId(result.data.config.kissflowKeyId || '');
    setDailyEnabled(result.data.config.dailyEnabled !== false);
  };

  useEffect(() => {
    if (backendMode) void load();
  }, [backendMode]);

  const save = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    const result = await apiV1Fetch<{ config: Config }>('/refexone-user-list/config', {
      method: 'PUT',
      body: JSON.stringify({
        userMasterToken: token,
        userMasterBaseUrl: baseUrl,
        kissflowKeyId: keyId,
        kissflowKeySecret: keySecret,
        dailyEnabled,
      }),
    });
    setSaving(false);
    if (!result.ok || !result.data?.config) {
      setError(result.error || 'Could not save');
      return;
    }
    setToken('');
    setKeySecret('');
    setConfig(result.data.config);
    setMessage('Saved. Preview and Import use this token and the Kissflow access keys.');
  };

  const runPreview = async () => {
    setLoading(true);
    setError('');
    setMessage('');
    const result = await apiV1Fetch<Preview>('/refexone-user-list/preview', { method: 'POST', body: '{}' }, { timeoutMs: 120000 });
    setLoading(false);
    if (!result.ok || !result.data) {
      setError(result.error || 'Preview failed');
      return;
    }
    setPreview(result.data);
    setMessage('Preview ready. No Kissflow rows were changed.');
  };

  const runImport = async () => {
    setRunning(true);
    setError('');
    setMessage('');
    const result = await apiV1Fetch<{ message?: string; status?: string }>('/refexone-user-list/run', {
      method: 'POST',
      body: '{}',
    }, { timeoutMs: 300000 });
    setRunning(false);
    if (!result.ok) {
      setError(result.error || 'Import failed');
      await load();
      return;
    }
    const status = result.data?.status || 'finished';
    const runMessage = result.data?.message || `Import ${status}`;
    if (status === 'failed' || status === 'partial') setError(runMessage);
    else setMessage(runMessage);
    await load();
  };

  return (
    <Layout title="RefexOne user list" breadcrumbs={[{ label: 'RefexOne user list' }]}>
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <GlassCard className="p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <Contact className="mt-0.5 h-5 w-5 shrink-0 text-[#0F6CBD]" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-foreground-900 sm:text-lg">Import RefexOne users into Kissflow</h2>
              <p className="mt-1 text-sm leading-6 text-foreground-600">
                Pulls the full RefexOne user list and writes it to Kissflow dataset Refexone_UserList.
                Existing rows keep their Unique Id. New users get the next ID automatically.
                Assigned Apps is not imported.
              </p>
            </div>
          </div>
        </GlassCard>

        <GlassCard className="p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-foreground-900">Connection</h3>
          <p className="mt-1 text-xs leading-5 text-foreground-500">
            Default Kissflow access is the Notification Engine production key. Paste a RefexOne reassignment key only if that key cannot write the dataset.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-foreground-700 sm:col-span-2">
              RefexOne base URL
              <input className="field-input mt-1 min-h-11 w-full text-base sm:text-sm" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
            </label>
            <label className="block text-xs font-semibold text-foreground-700 sm:col-span-2">
              User Master token
              <input
                className="field-input mt-1 min-h-11 w-full text-base sm:text-sm"
                type="password"
                autoComplete="off"
                placeholder={config?.hasUserMasterToken ? `Saved ${config.userMasterTokenMasked}` : 'Paste permanent User Master token'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
            <label className="block text-xs font-semibold text-foreground-700">
              Kissflow access key id override
              <input className="field-input mt-1 min-h-11 w-full text-base sm:text-sm" value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="Leave blank to use saved NE key" />
            </label>
            <label className="block text-xs font-semibold text-foreground-700">
              Kissflow access key secret override
              <input
                className="field-input mt-1 min-h-11 w-full text-base sm:text-sm"
                type="password"
                autoComplete="off"
                placeholder={config?.hasKissflowOverride ? `Saved ${config.kissflowKeySecretMasked}` : 'Optional'}
                value={keySecret}
                onChange={(e) => setKeySecret(e.target.value)}
              />
            </label>
          </div>
          <label className="mt-3 flex min-h-11 items-center gap-2 text-sm text-foreground-800">
            <input type="checkbox" checked={dailyEnabled} onChange={(e) => setDailyEnabled(e.target.checked)} />
            Run daily after the RefexOne midnight HR sync
          </label>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => void load()} loading={loading}>Refresh</Button>
            <Button type="button" className="min-h-11" onClick={() => void save()} loading={saving} disabled={!isAdmin || !backendMode}>Save</Button>
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => void runPreview()} loading={loading} disabled={!backendMode}>Preview</Button>
            <Button type="button" className="min-h-11" onClick={() => void runImport()} loading={running} disabled={!isAdmin || !backendMode}>Import now</Button>
          </div>
          {error ? <p className="mt-3 text-sm text-red-700">{error}</p> : null}
          {message ? <p className="mt-3 text-sm text-emerald-800">{message}</p> : null}
          {!isAdmin ? <p className="mt-3 text-sm text-foreground-600">Only an Admin can save or import.</p> : null}
        </GlassCard>

        {preview ? (
          <GlassCard className="p-4 sm:p-5">
            <h3 className="text-sm font-semibold text-foreground-900">Preview</h3>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-foreground-500">RefexOne users</dt><dd className="font-semibold">{preview.sourceUsers}</dd></div>
              <div><dt className="text-xs text-foreground-500">Kissflow rows</dt><dd className="font-semibold">{preview.kissflowRows}</dd></div>
              <div><dt className="text-xs text-foreground-500">Would update</dt><dd className="font-semibold">{preview.wouldUpdate}</dd></div>
              <div><dt className="text-xs text-foreground-500">Would create</dt><dd className="font-semibold">{preview.wouldCreate}</dd></div>
              <div><dt className="text-xs text-foreground-500">Skipped</dt><dd className="font-semibold">{preview.skipped}</dd></div>
              <div><dt className="text-xs text-foreground-500">Duplicates collapsed</dt><dd className="font-semibold">{preview.duplicatesRemoved ?? 0}</dd></div>
              <div><dt className="text-xs text-foreground-500">Duplicate Kissflow rows</dt><dd className="font-semibold">{preview.kissflowDuplicateRows ?? 0}</dd></div>
              <div><dt className="text-xs text-foreground-500">Next Unique Id</dt><dd className="font-semibold">{preview.nextUniqueId}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-foreground-500">Duplicates collapsed = RefexOne records that share an email; only the active record with an employee id is imported.</p>
            <p className="mt-3 text-xs text-foreground-500">Kissflow key source: {preview.kissflowCredentialSource}. Dataset: {preview.datasetId}.</p>
          </GlassCard>
        ) : null}

        <GlassCard className="p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-foreground-900">Recent imports</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-foreground-500">
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Users</th>
                  <th className="py-2 pr-3">Created</th>
                  <th className="py-2 pr-3">Updated</th>
                  <th className="py-2 pr-3">Failed</th>
                  <th className="py-2 pr-3">Message</th>
                </tr>
              </thead>
              <tbody>
                {runs.length === 0 ? (
                  <tr><td className="py-3 text-foreground-500" colSpan={8}>No imports yet.</td></tr>
                ) : runs.map((run) => (
                  <tr key={run.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3 whitespace-nowrap">{new Date(run.started_at).toLocaleString('en-IN')}</td>
                    <td className="py-2 pr-3">{run.trigger_source}</td>
                    <td className="py-2 pr-3">{run.status}</td>
                    <td className="py-2 pr-3">{run.source_users}</td>
                    <td className="py-2 pr-3">{run.created_rows}</td>
                    <td className="py-2 pr-3">{run.updated_rows}</td>
                    <td className="py-2 pr-3">{run.failed_rows}</td>
                    <td className="py-2 pr-3 text-foreground-600">{run.message || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
      </div>
    </Layout>
  );
}
