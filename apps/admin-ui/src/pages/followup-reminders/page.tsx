import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, RefreshCw } from 'lucide-react';
import Layout from '@/components/feature/Layout';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/hooks/AuthContext';
import type { KissflowApplication } from '@/mocks/applications';
import {
  loadApplicationsFromBackend,
  resolveBackendApplicationId,
  stubCatalogApplications,
  toDbEnvironment,
} from '@/services/applicationsApi';
import { syncFieldsOnBackend } from '@/services/fieldsApi';
import {
  loadKissflowCredentialsFromBackend,
  saveKissflowCredentialsToBackend,
} from '@/services/kissflowCredentialsApi';
import {
  loadFollowupConfig,
  loadFollowupFields,
  loadFollowupHistory,
  previewFollowups,
  runFollowupReminders,
  saveFollowupConfig,
  sendMockFollowupMail,
  syncFollowupLeads,
  type FollowupConfig,
  type FollowupField,
  type FollowupItem,
  type FollowupSendLog,
  type FollowupSendResult,
} from '@/services/followupRemindersApi';

const emptyConfig = (environment: string, applicationId: string): FollowupConfig => ({
  environment,
  application_id: applicationId,
  process_id: '',
  enabled: false,
  datetime_field: 'Latest_Followup_Date',
  recipient_field: 'Final_Sales_Person_user',
  title_field: 'Name',
  status_field: 'Lead_Status',
  reminder_minutes: 30,
  upcoming_enabled: true,
  digest_enabled: true,
  digest_hour: 8,
  digest_minute: 0,
  timezone: 'Asia/Kolkata',
  skip_closed: true,
});

const LEAD_TRACKER_APP_ID = 'Lead_Trcaker_A00';

function leadTrackerFromApps(applications: KissflowApplication[]): KissflowApplication | null {
  return applications.find((app) => resolveBackendApplicationId(app) === LEAD_TRACKER_APP_ID) || applications[0] || null;
}

function FieldSelect({
  label,
  value,
  fields,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  fields: FollowupField[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="block text-xs font-semibold text-foreground-700">
      {label}
      <select
        className="mt-1.5 h-10 w-full rounded-[10px] border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select a field</option>
        {value && !fields.some((field) => field.name === value) ? (
          <option value={value}>{value}</option>
        ) : null}
        {fields.map((field) => (
          <option key={field.name} value={field.name}>
            {field.label || field.name} · {field.name}{field.type ? ` · ${field.type}` : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

function FollowupTable({ title, rows, empty }: { title: string; rows: FollowupItem[]; empty: string }) {
  return (
    <GlassCard className="p-4">
      <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">{empty}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">Customer</th>
                <th className="py-2 pr-3">Lead Stage</th>
                <th className="py-2 pr-3">Lead</th>
                <th className="py-2 pr-3">Owner email</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.instance_id}-${row.followup_at}`} className="border-t border-slate-100">
                  <td className="py-2 pr-3 whitespace-nowrap">{row.followup_label || '—'}</td>
                  <td className="py-2 pr-3">{row.customer || '—'}</td>
                  <td className="py-2 pr-3">{row.lead_stage || '—'}</td>
                  <td className="py-2 pr-3">{row.title}</td>
                  <td className="py-2 pr-3">{row.recipient_email || '—'}</td>
                  <td className="py-2">{row.status || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
}

export default function FollowupRemindersPage() {
  const { isAdmin, user } = useAuth();
  const [apps, setApps] = useState<KissflowApplication[]>(() => stubCatalogApplications());
  const [selectedId, setSelectedId] = useState(() => leadTrackerFromApps(stubCatalogApplications())?.id || '');
  const [fields, setFields] = useState<FollowupField[]>([]);
  const [processes, setProcesses] = useState<Array<{ process_id: string; process_name: string }>>([]);
  const [config, setConfig] = useState<FollowupConfig | null>(null);
  const [upcoming, setUpcoming] = useState<FollowupItem[]>([]);
  const [today, setToday] = useState<FollowupItem[]>([]);
  const [history, setHistory] = useState<FollowupSendLog[]>([]);
  const [lastResults, setLastResults] = useState<FollowupSendResult[]>([]);
  const [logFilter, setLogFilter] = useState<'all' | 'sent' | 'failed' | 'skipped'>('all');
  const [source, setSource] = useState('');
  const [recordCount, setRecordCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [leadSyncing, setLeadSyncing] = useState(false);
  const [running, setRunning] = useState(false);
  const [mocking, setMocking] = useState(false);
  const [testRecipient, setTestRecipient] = useState(user?.email || '');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [mockPreview, setMockPreview] = useState<{ to: string; subject: string; html: string } | null>(null);
  const [accessKeyId, setAccessKeyId] = useState('');
  const [accessKeySecret, setAccessKeySecret] = useState('');
  const [accountId, setAccountId] = useState('');
  const [subdomain, setSubdomain] = useState('');
  const [credsConfigured, setCredsConfigured] = useState(false);
  const [savingCreds, setSavingCreds] = useState(false);

  const selectedApp = useMemo(
    () => apps.find((app) => app.id === selectedId) || null,
    [apps, selectedId],
  );

  const loadApps = useCallback(async () => {
    const result = await loadApplicationsFromBackend();
    if (result.applications.length) {
      setApps(result.applications);
      const leadTracker = leadTrackerFromApps(result.applications);
      setSelectedId((current) => {
        if (current && result.applications.some((app) => app.id === current)) return current;
        return leadTracker?.id || current;
      });
    }
    if (!result.applications.length) {
      throw new Error(result.error || 'Could not load applications');
    }
    if (result.error) setError(result.error);
  }, []);

  const refresh = useCallback(async (app: KissflowApplication, nextConfig?: FollowupConfig) => {
    const environment = toDbEnvironment(app.environment);
    const applicationId = resolveBackendApplicationId(app);
    const [configRes, fieldsRes, hist] = await Promise.all([
      loadFollowupConfig(environment, applicationId),
      loadFollowupFields(environment, applicationId, nextConfig?.process_id || undefined),
      loadFollowupHistory(environment, applicationId),
    ]);
    if (hist.data?.items) setHistory(hist.data.items);
    if (!configRes.ok || !configRes.data) {
      throw new Error(configRes.error || 'Could not load reminder settings');
    }
    const loaded = { ...emptyConfig(environment, applicationId), ...configRes.data.config };
    loaded.datetime_field = 'Latest_Followup_Date';
    loaded.recipient_field = 'Final_Sales_Person_user';
    loaded.title_field = loaded.title_field || 'Name';
    loaded.status_field = 'Lead_Status';
    if (!loaded.process_id && fieldsRes.data?.process_id) loaded.process_id = fieldsRes.data.process_id;
    const merged = nextConfig ? { ...loaded, ...nextConfig } : loaded;
    merged.datetime_field = 'Latest_Followup_Date';
    merged.recipient_field = 'Final_Sales_Person_user';
    merged.status_field = 'Lead_Status';
    setConfig(merged);
    setFields(fieldsRes.data?.fields || []);
    setProcesses(fieldsRes.data?.processes || []);
    if (!fieldsRes.ok) {
      throw new Error(fieldsRes.error || 'Could not load reminder fields');
    }
    const preview = await previewFollowups(environment, applicationId, merged);
    if (!preview.ok || !preview.data) {
      throw new Error(preview.error || 'Could not load follow-up preview');
    }
    setUpcoming(preview.data.upcoming || []);
    setToday(preview.data.today || []);
    setSource(preview.data.source || '');
    setRecordCount(preview.data.record_count || 0);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await loadApps();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load applications');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadApps]);

  useEffect(() => {
    if (!selectedApp) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      setMessage('');
      try {
        const environment = selectedApp.environment === 'Development' ? 'Development' : 'Production';
        const credentialsPromise = loadKissflowCredentialsFromBackend(environment);
        await refresh(selectedApp);
        const stored = await credentialsPromise;
        if (!cancelled && stored) {
          setAccessKeyId(stored.access_key_id || selectedApp.accessKeyId || '');
          setAccessKeySecret('');
          setAccountId(stored.kissflow_account_id || selectedApp.accountId || '');
          setSubdomain(stored.subdomain || selectedApp.subdomain || '');
          setCredsConfigured(Boolean(stored.configured && stored.access_key_id));
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load reminders');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedApp, refresh]);

  const updateConfig = (patch: Partial<FollowupConfig>) => {
    setConfig((current) => (current ? { ...current, ...patch } : current));
  };

  const handleSave = async () => {
    if (!selectedApp || !config) return;
    setSaving(true);
    setError('');
    setMessage('');
    const result = await saveFollowupConfig(
      toDbEnvironment(selectedApp.environment),
      resolveBackendApplicationId(selectedApp),
      config,
    );
    setSaving(false);
    if (!result.ok) {
      setError(result.error || 'Could not save reminder settings');
      return;
    }
    setMessage('Reminder settings saved.');
    await refresh(selectedApp, result.data?.config);
  };

  const handleSyncFields = async () => {
    if (!selectedApp) return;
    setSyncing(true);
    setError('');
    const processId = config?.process_id || selectedApp.processIds[0] || selectedApp.appId;
    const result = await syncFieldsOnBackend(selectedApp, processId);
    setSyncing(false);
    if (!result.ok) {
      setError(result.error || 'Field sync failed. You can still map fields from stored records.');
    }
    await refresh(selectedApp, config || undefined);
  };

  const handlePreview = async () => {
    if (!selectedApp || !config) return;
    setError('');
    await refresh(selectedApp, config);
  };

  const handleSaveCreds = async () => {
    if (!selectedApp) return;
    const keyId = accessKeyId.trim();
    const secret = accessKeySecret.trim();
    if (!keyId) {
      setError('Access Key ID is required.');
      return;
    }
    if (!secret && !credsConfigured) {
      setError('Access Key Secret is required.');
      return;
    }
    setSavingCreds(true);
    setError('');
    setMessage('');
    const environment = selectedApp.environment === 'Development' ? 'Development' : 'Production';
    const result = await saveKissflowCredentialsToBackend({
      environment,
      accountId: accountId.trim() || selectedApp.accountId,
      subdomain: subdomain.trim() || selectedApp.subdomain,
      accessKeyId: keyId,
      accessKeySecret: secret,
    });
    setSavingCreds(false);
    if (!result.ok) {
      setError(result.error || 'Could not save Access Key ID and Secret');
      return;
    }
    setAccessKeySecret('');
    setCredsConfigured(true);
    setMessage('Access Key ID and Secret saved. Sync RGML leads to load the latest follow-ups.');
  };

  const handleLeadSync = async () => {
    if (!selectedApp) return;
    setLeadSyncing(true);
    setError('');
    setMessage('');
    const result = await syncFollowupLeads(
      toDbEnvironment(selectedApp.environment),
      resolveBackendApplicationId(selectedApp),
      config?.process_id || undefined,
    );
    setLeadSyncing(false);
    if (!result.ok || !result.data) {
      setError(result.error || 'RGML lead sync failed');
      return;
    }
    setMessage(
      `Synced ${result.data.rgml_count} RGML leads from ${result.data.total_count} Lead Tracker records. ${result.data.mapped_count} follow-up times updated.`,
    );
    await refresh(selectedApp, config || undefined);
  };

  const handleMockMail = async () => {
    if (!selectedApp) return;
    setMocking(true);
    setError('');
    setMessage('');
    const result = await sendMockFollowupMail(
      toDbEnvironment(selectedApp.environment),
      resolveBackendApplicationId(selectedApp),
      'raghul.je@refex.co.in',
    );
    setMocking(false);
    if (!result.ok || !result.data) {
      setError(result.error || 'Mock email failed');
      return;
    }
    if (result.data.html) {
      setMockPreview({
        to: result.data.to,
        subject: result.data.subject,
        html: result.data.html,
      });
    }
    if (result.data.status !== 'sent') {
      setError(result.data.reason || 'Mock email failed');
      await refresh(selectedApp, config || undefined);
      return;
    }
    setMessage(`Mock follow-up email sent to ${result.data.to}.`);
    await refresh(selectedApp, config || undefined);
  };

  const handleRun = async (kind: 'upcoming' | 'digest' | 'both', test: boolean) => {
    if (!selectedApp || !config) return;
    setRunning(true);
    setError('');
    setMessage('');
    const save = await saveFollowupConfig(
      toDbEnvironment(selectedApp.environment),
      resolveBackendApplicationId(selectedApp),
      config,
    );
    if (!save.ok) {
      setRunning(false);
      setError(save.error || 'Save settings before sending');
      return;
    }
    const result = await runFollowupReminders(
      toDbEnvironment(selectedApp.environment),
      resolveBackendApplicationId(selectedApp),
      {
        kind,
        test_recipient: test ? testRecipient.trim() : undefined,
        force: true,
      },
    );
    setRunning(false);
    if (!result.ok) {
      setError(result.error || 'Reminder send failed');
      return;
    }
    const rows = result.data?.results || [];
    setLastResults(rows);
    const summary = result.data?.summary;
    const failed = rows.filter((row) => row.status === 'failed');
    const sent = rows.filter((row) => row.status === 'sent');
    const skipped = rows.filter((row) => row.status === 'skipped');
    if (failed.length) {
      setError(
        `${failed.length} email${failed.length === 1 ? '' : 's'} failed. ${failed[0].reason || failed[0].error || 'See the send log for the reason.'}`,
      );
    } else if (sent.length) {
      setMessage(
        test
          ? `Test reminder sent to ${testRecipient}.`
          : `${sent.length} reminder email${sent.length === 1 ? '' : 's'} sent.`,
      );
    } else if (skipped.length) {
      setMessage(skipped[0].reason || 'No reminder email was sent.');
    } else if (summary) {
      setMessage(`Send finished. Sent ${summary.sent}, failed ${summary.failed}, not sent ${summary.skipped}.`);
    }
    await refresh(selectedApp, save.data?.config);
  };

  const visibleHistory = history.filter((row) => logFilter === 'all' || row.status === logFilter);

  const statusLabel = (status: string) => {
    if (status === 'sent') return 'Sent';
    if (status === 'failed') return 'Failed';
    if (status === 'skipped') return 'Not sent';
    return status;
  };

  const statusClass = (status: string) => {
    if (status === 'sent') return 'bg-emerald-50 text-emerald-700';
    if (status === 'failed') return 'bg-red-50 text-red-700';
    return 'bg-slate-100 text-slate-600';
  };

  const formatWhen = (value?: string) => {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  };

  return (
    <Layout>
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Calendar reminders</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">Follow-up reminders</h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              RGML leads are loaded from the Lead Tracker admin list, filtered to Website_and_form = Refex Mobility. This module uses follow-up dates only: Latest_Followup_Date and each Follow_Up_Date_Time row. Reminders go to Final_Sales_Person_user. Leads sync automatically every day at 5:30 AM IST, and you can also click Sync RGML leads.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={leadSyncing} onClick={handleLeadSync} disabled={!selectedApp || !isAdmin || loading}>
              Sync RGML leads
            </Button>
            <Button variant="secondary" leftIcon={<RefreshCw className="h-4 w-4" />} onClick={handlePreview} disabled={!selectedApp || loading}>
              Refresh preview
            </Button>
          </div>
        </div>

        {loading ? <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Loading Lead Tracker follow-ups…</p> : null}
        {error ? <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}
        {message ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{message}</p> : null}

        <GlassCard className="p-4 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-800">API authentication</h2>
            <p className="mt-1 text-xs text-slate-500">
              Used as X-Access-Key-Id / X-Access-Key-Secret when loading RGML leads from Kissflow.
              {credsConfigured ? ' Keys are saved. Leave the secret blank to keep the current value.' : ''}
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Input
              label="Access Key ID"
              value={accessKeyId}
              disabled={!isAdmin}
              autoComplete="off"
              placeholder="X-Access-Key-Id"
              className="font-mono text-xs"
              onChange={(event) => setAccessKeyId(event.target.value)}
            />
            <Input
              label="Access Key Secret"
              type="password"
              value={accessKeySecret}
              disabled={!isAdmin}
              autoComplete="new-password"
              placeholder={credsConfigured ? '••••••••  (leave blank to keep)' : 'X-Access-Key-Secret'}
              className="font-mono text-xs"
              onChange={(event) => setAccessKeySecret(event.target.value)}
            />
          </div>
          <div>
            <Button variant="secondary" loading={savingCreds} onClick={handleSaveCreds} disabled={!selectedApp || !isAdmin}>
              Save API keys
            </Button>
          </div>
        </GlassCard>

        <GlassCard className="p-4 space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block text-xs font-semibold text-foreground-700">
              Application
              <select
                className="mt-1.5 h-10 w-full rounded-[10px] border border-slate-200 bg-white px-3 text-sm font-normal"
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
              >
                {apps.map((app) => (
                  <option key={app.id} value={app.id}>{app.displayName || app.name}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-foreground-700">
              Process
              <select
                className="mt-1.5 h-10 w-full rounded-[10px] border border-slate-200 bg-white px-3 text-sm font-normal"
                value={config?.process_id || ''}
                onChange={(event) => updateConfig({ process_id: event.target.value })}
              >
                <option value="">All processes</option>
                {processes.map((process) => (
                  <option key={process.process_id} value={process.process_id}>
                    {process.process_name || process.process_id}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" loading={syncing} onClick={handleSyncFields} disabled={!selectedApp || !isAdmin}>
              List fields from API
            </Button>
            <p className="text-xs text-slate-500">
              {fields.length ? `${fields.length} fields loaded` : 'Sync fields to list names from the application API.'}
              {source ? ` · records from ${source} (${recordCount})` : ''}
            </p>
          </div>

          {config ? (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                <FieldSelect label="Follow-up date and time" value="Latest_Followup_Date" fields={fields} disabled onChange={() => undefined} />
                <FieldSelect label="Reminder recipient" value="Final_Sales_Person_user" fields={fields} disabled onChange={() => undefined} />
                <FieldSelect label="Lead / record name" value={config.title_field || 'Name'} fields={fields} disabled={!isAdmin} onChange={(title_field) => updateConfig({ title_field })} />
                <FieldSelect label="Status" value="Lead_Status" fields={fields} disabled onChange={() => undefined} />
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <Input
                  label="Reminder minutes before"
                  type="number"
                  min={5}
                  max={1440}
                  value={config.reminder_minutes}
                  disabled={!isAdmin}
                  onChange={(event) => updateConfig({ reminder_minutes: Number(event.target.value) || 30 })}
                />
                <Input
                  label="Morning digest hour (IST)"
                  type="number"
                  min={0}
                  max={23}
                  value={config.digest_hour}
                  disabled={!isAdmin}
                  onChange={(event) => updateConfig({ digest_hour: Number(event.target.value) || 0 })}
                />
                <Input
                  label="Test email"
                  value={testRecipient}
                  disabled={!isAdmin}
                  onChange={(event) => setTestRecipient(event.target.value)}
                />
              </div>

              <div className="flex flex-wrap gap-4 text-sm text-slate-700">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={config.enabled} disabled={!isAdmin} onChange={(event) => updateConfig({ enabled: event.target.checked })} />
                  Enable automatic reminders
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={config.upcoming_enabled} disabled={!isAdmin} onChange={(event) => updateConfig({ upcoming_enabled: event.target.checked })} />
                  30-minute reminder
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={config.digest_enabled} disabled={!isAdmin} onChange={(event) => updateConfig({ digest_enabled: event.target.checked })} />
                  Morning digest
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={config.skip_closed} disabled={!isAdmin} onChange={(event) => updateConfig({ skip_closed: event.target.checked })} />
                  Skip closed leads
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button loading={saving} onClick={handleSave} disabled={!isAdmin}>Save settings</Button>
                <Button variant="secondary" loading={running} onClick={() => handleRun('upcoming', true)} disabled={!isAdmin}>
                  Test 30-minute reminder
                </Button>
                <Button variant="secondary" loading={running} onClick={() => handleRun('digest', true)} disabled={!isAdmin}>
                  Test morning digest
                </Button>
                <Button loading={running} onClick={() => handleRun('digest', false)} disabled={!isAdmin}>
                  Send today's follow-ups
                </Button>
                <Button variant="secondary" loading={mocking} onClick={handleMockMail} disabled={!isAdmin}>
                  Send mock email
                </Button>
              </div>
            </>
          ) : null}
        </GlassCard>

        <div className="grid gap-4 xl:grid-cols-2">
          <FollowupTable
            title={`Next ${config?.reminder_minutes || 30} minutes`}
            rows={upcoming}
            empty="No follow-ups in the reminder window."
          />
          <FollowupTable
            title="Today's follow-ups"
            rows={today}
            empty="No remaining follow-ups scheduled for today."
          />
        </div>

        {mockPreview ? (
          <GlassCard className="p-4">
            <h3 className="text-sm font-semibold text-slate-800">Mock email preview</h3>
            <p className="mt-1 text-sm text-slate-600">To {mockPreview.to}</p>
            <p className="text-sm text-slate-600">Subject: {mockPreview.subject}</p>
            <iframe
              title="Mock follow-up email"
              className="mt-3 h-[34rem] w-full rounded-xl border border-slate-200 bg-slate-50"
              srcDoc={mockPreview.html}
            />
          </GlassCard>
        ) : null}

        {lastResults.length ? (
          <GlassCard className="p-4">
            <h3 className="text-sm font-semibold text-slate-800">Last send result</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">To</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {lastResults.map((row, index) => (
                    <tr key={`${row.kind}-${row.recipient}-${index}`} className="border-t border-slate-100">
                      <td className="py-2 pr-3">{row.kind}</td>
                      <td className="py-2 pr-3">{row.recipient}</td>
                      <td className="py-2 pr-3">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusClass(row.status)}`}>
                          {statusLabel(row.status)}
                        </span>
                      </td>
                      <td className="py-2 text-slate-600">{row.reason || row.error || (row.status === 'sent' ? 'Delivered to SMTP' : '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        ) : null}

        <GlassCard className="p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-semibold text-slate-800">Send log</h3>
            </div>
            <div className="flex flex-wrap gap-2">
              {(['all', 'sent', 'failed', 'skipped'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setLogFilter(value)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    logFilter === value ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {value === 'all' ? 'All' : statusLabel(value)}
                </button>
              ))}
            </div>
          </div>
          {visibleHistory.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No reminder send attempts logged yet.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">When</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Trigger</th>
                    <th className="py-2 pr-3">To</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Reason</th>
                    <th className="py-2">Subject</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleHistory.map((row) => (
                    <tr key={row.send_id} className="border-t border-slate-100 align-top">
                      <td className="py-2 pr-3 whitespace-nowrap">{formatWhen(row.sent_at)}</td>
                      <td className="py-2 pr-3">{row.kind}</td>
                      <td className="py-2 pr-3">{row.trigger_source || 'manual'}</td>
                      <td className="py-2 pr-3">
                        {row.recipient_email}
                        {row.intended_recipient && row.intended_recipient !== row.recipient_email
                          ? ` (owner ${row.intended_recipient})`
                          : ''}
                      </td>
                      <td className="py-2 pr-3">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusClass(row.status)}`}>
                          {statusLabel(row.status)}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-600">
                        {row.status === 'sent' ? 'Sent successfully' : (row.error_message || '—')}
                      </td>
                      <td className="py-2 text-slate-600">{row.subject || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>
      </div>
    </Layout>
  );
}
