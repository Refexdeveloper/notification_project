import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Download,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import Layout from '@/components/feature/Layout';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import {
  downloadCronDailyReport,
  loadCronControl,
  loadCronLogs,
  runCronSchedule,
  syncCronCloud,
  updateCronControl,
  type CronControlItem,
  type CronControlSummary,
  type CronDailyStatus,
  type CronLogItem,
} from '@/services/cronControlApi';

type StatusFilter = 'all' | CronDailyStatus | 'active' | 'paused';

function todayIst(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parseEmails(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of text.split(/[,;\n]+/)) {
    const email = token.trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function invalidTokens(text: string): string[] {
  return text
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter((t) => t && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t));
}

function statusChipClass(status: CronDailyStatus): string {
  if (status === 'sent') return 'chip-success';
  if (status === 'failed_to_send') return 'chip-danger';
  if (status === 'pending') return 'chip-warn';
  return 'chip-muted';
}

function SummaryCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: 'ok' | 'bad' | 'warn' | 'neutral';
}) {
  const toneClass =
    tone === 'ok'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : tone === 'bad'
        ? 'border-rose-200 bg-rose-50 text-rose-900'
        : tone === 'warn'
          ? 'border-amber-200 bg-amber-50 text-amber-900'
          : 'border-border-100 bg-white text-foreground-800';
  return (
    <div className={`rounded-xl border px-4 py-3 ${toneClass}`}>
      <div className="text-[11px] font-semibold uppercase tracking-wide opacity-70">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

export default function CronControlPage() {
  const [items, setItems] = useState<CronControlItem[]>([]);
  const [summary, setSummary] = useState<CronControlSummary | null>(null);
  const [day, setDay] = useState(todayIst);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [appFilter, setAppFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedId, setSelectedId] = useState('');
  const [toText, setToText] = useState('');
  const [ccText, setCcText] = useState('');
  const [bccText, setBccText] = useState('');
  const [testRecipient, setTestRecipient] = useState('');
  const [busy, setBusy] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [actionError, setActionError] = useState('');
  const [logs, setLogs] = useState<CronLogItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    const result = await loadCronControl({ day, environment: 'production' });
    setItems(result.items);
    setSummary(result.summary);
    if (result.day) setDay(result.day);
    if (!result.ok) setLoadError(result.error || 'Failed to load');
    else if (result.error) setLoadError(result.error);
    setLoading(false);
  }, [day]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const apps = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (!map.has(item.application_id)) {
        map.set(item.application_id, item.application_name || item.application_id);
      }
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (appFilter && item.application_id !== appFilter) return false;
      if (statusFilter === 'active' && !item.is_active) return false;
      if (statusFilter === 'paused' && item.is_active) return false;
      if (
        statusFilter !== 'all'
        && statusFilter !== 'active'
        && statusFilter !== 'paused'
        && item.daily_status !== statusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return [
        item.name,
        item.template_name,
        item.application_name,
        item.cron_expression,
        ...item.recipients_to,
        ...item.recipients_cc,
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [items, search, appFilter, statusFilter]);

  const selected = filtered.find((i) => i.id === selectedId) || items.find((i) => i.id === selectedId) || null;

  useEffect(() => {
    if (!selected) {
      setToText('');
      setCcText('');
      setBccText('');
      setLogs([]);
      return;
    }
    setToText(selected.recipients_to.join(', '));
    setCcText(selected.recipients_cc.join(', '));
    setBccText(selected.recipients_bcc.join(', '));
    setActionMsg('');
    setActionError('');
    setLogsLoading(true);
    void loadCronLogs(selected.id).then((result) => {
      setLogs(result.items);
      setLogsLoading(false);
      if (!result.ok) setActionError(result.error || 'Failed to load logs');
    });
  }, [selected?.id]);

  const mergeItem = (next: CronControlItem) => {
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.id === next.id);
      if (idx < 0) return prev;
      const merged = {
        ...prev[idx],
        ...next,
        daily_status: prev[idx].daily_status,
        daily_status_label: prev[idx].daily_status_label,
        today_run: prev[idx].today_run,
        last_run: prev[idx].last_run,
        day: prev[idx].day,
      };
      const copy = [...prev];
      copy[idx] = merged;
      return copy;
    });
  };

  const saveRecipients = async () => {
    if (!selected) return;
    const bad = [
      ...invalidTokens(toText).map((t) => `To: ${t}`),
      ...invalidTokens(ccText).map((t) => `Cc: ${t}`),
      ...invalidTokens(bccText).map((t) => `Bcc: ${t}`),
    ];
    if (bad.length) {
      setActionError(`Not a valid email — ${bad.join(', ')}`);
      return;
    }
    const to = parseEmails(toText);
    if (selected.is_active && to.length === 0) {
      setActionError('Active schedules need at least one To address (or pause first).');
      return;
    }
    setBusy('save');
    setActionError('');
    setActionMsg('');
    const result = await updateCronControl(selected.id, {
      recipients_to: to,
      recipients_cc: parseEmails(ccText),
      recipients_bcc: parseEmails(bccText),
    });
    setBusy('');
    if (!result.ok || !result.item) {
      setActionError(result.error || 'Save failed');
      return;
    }
    mergeItem(result.item);
    setActionMsg(result.cloudWarning ? `Saved · ${result.cloudWarning}` : 'Recipients saved');
  };

  const toggleActive = async (item: CronControlItem, nextActive: boolean) => {
    if (nextActive && item.recipients_to.length === 0 && parseEmails(toText).length === 0) {
      setSelectedId(item.id);
      setActionError('Add at least one To recipient before turning cron on.');
      return;
    }
    setBusy(`toggle-${item.id}`);
    setActionError('');
    setActionMsg('');
    const result = await updateCronControl(item.id, { is_active: nextActive });
    setBusy('');
    if (!result.ok || !result.item) {
      setActionError(result.error || 'Failed to update cron');
      return;
    }
    mergeItem(result.item);
    setSummary((prev) =>
      prev
        ? {
            ...prev,
            active: prev.active + (nextActive ? 1 : -1),
            paused: prev.paused + (nextActive ? -1 : 1),
          }
        : prev,
    );
    setActionMsg(
      nextActive
        ? `Cron enabled for ${item.name}${result.cloudWarning ? ` · ${result.cloudWarning}` : ''}`
        : `Cron paused for ${item.name}${result.cloudWarning ? ` · ${result.cloudWarning}` : ''}`,
    );
  };

  const runNow = async (mode: 'live' | 'test') => {
    if (!selected) return;
    if (mode === 'test') {
      const email = testRecipient.trim().toLowerCase();
      if (!email || !email.includes('@')) {
        setActionError('Enter a valid test recipient email');
        return;
      }
    }
    setBusy(mode === 'live' ? 'run-live' : 'run-test');
    setActionError('');
    setActionMsg('');
    const result = await runCronSchedule(selected.id, {
      async: true,
      testRecipient: mode === 'test' ? testRecipient.trim().toLowerCase() : undefined,
    });
    setBusy('');
    if (!result.ok) {
      setActionError(result.error || 'Run failed');
      return;
    }
    setActionMsg(result.message || 'Run queued');
    setTimeout(() => {
      void refresh();
      void loadCronLogs(selected.id).then((r) => setLogs(r.items));
    }, 2500);
  };

  const syncCloud = async () => {
    setBusy('sync');
    setActionError('');
    setActionMsg('');
    const result = await syncCronCloud();
    setBusy('');
    if (!result.ok) {
      setActionError(result.error || 'Cloud sync failed');
      return;
    }
    setActionMsg(`Cloud Scheduler synced · ${result.synced} ok · ${result.failed} failed`);
  };

  const downloadReport = async (failuresOnly: boolean) => {
    setBusy(failuresOnly ? 'dl-fail' : 'dl-status');
    setActionError('');
    const result = await downloadCronDailyReport({ day, failuresOnly });
    setBusy('');
    if (!result.ok) setActionError(result.error || 'Download failed');
    else setActionMsg(failuresOnly ? 'Failure report downloaded' : 'Daily status report downloaded');
  };

  return (
    <Layout breadcrumbs={[{ label: 'Home', path: '/applications' }, { label: 'Cron Control' }]}>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="page-title">Cron Control</h1>
          <p className="page-subtitle">
            Schedulers, daily send status, pause/resume, To/Cc lists, run now, and failure reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            className="!h-10 w-[160px]"
            aria-label="Report day"
          />
          <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void downloadReport(false)}
            loading={busy === 'dl-status'}
          >
            <Download className="w-3.5 h-3.5" />
            Daily status
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void downloadReport(true)}
            loading={busy === 'dl-fail'}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Failure report
          </Button>
          <Button variant="primary" size="sm" onClick={() => void syncCloud()} loading={busy === 'sync'}>
            <CloudUpload className="w-3.5 h-3.5" />
            Sync Cloud Scheduler
          </Button>
        </div>
      </div>

      {summary && (
        <div className="mb-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <SummaryCard label="Schedulers" value={summary.total} />
          <SummaryCard label="Active" value={summary.active} tone="ok" />
          <SummaryCard label="Paused" value={summary.paused} />
          <SummaryCard label="Sent today" value={summary.sent} tone="ok" />
          <SummaryCard label="Failed to send" value={summary.failed_to_send} tone="bad" />
          <SummaryCard label="No run today" value={summary.no_run} tone="warn" />
        </div>
      )}

      {loadError && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 break-words">
          {loadError}
        </div>
      )}
      {actionError && (
        <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 break-words">
          {actionError}
        </div>
      )}
      {actionMsg && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 break-words">
          {actionMsg}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4 flex-wrap">
        <div className="w-full sm:flex-1 sm:max-w-sm">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search schedule, app, email…"
            leftSlot={<Search className="w-4 h-4" />}
          />
        </div>
        <select
          value={appFilter}
          onChange={(e) => setAppFilter(e.target.value)}
          className="field-input !h-11 w-full sm:!w-auto sm:min-w-[200px]"
          aria-label="Application"
        >
          <option value="">All applications</option>
          {apps.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1 glass rounded-[14px] p-1 self-start flex-wrap">
          {(
            [
              ['all', 'All'],
              ['sent', 'Sent'],
              ['failed_to_send', 'Failed'],
              ['no_run', 'No run'],
              ['active', 'Active'],
              ['paused', 'Paused'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold cursor-pointer ${
                statusFilter === key ? 'bg-primary-600 text-white' : 'text-foreground-600 hover:bg-background-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1.2fr_0.8fr] gap-4">
        <div className="glass rounded-2xl overflow-hidden min-h-[420px]">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-24 text-sm text-foreground-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading schedulers…
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              variant="schedules"
              title="No schedulers"
              description="No cron schedules match this filter for the selected day."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border-100 text-left text-[11px] uppercase tracking-wide text-foreground-500">
                    <th className="px-4 py-3 font-semibold">Schedule</th>
                    <th className="px-3 py-3 font-semibold">Cron</th>
                    <th className="px-3 py-3 font-semibold">To / Cc</th>
                    <th className="px-3 py-3 font-semibold">Daily</th>
                    <th className="px-3 py-3 font-semibold">Cron</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((item) => {
                    const selectedRow = selectedId === item.id;
                    return (
                      <tr
                        key={item.id}
                        onClick={() => setSelectedId(item.id)}
                        className={`border-b border-border-50 cursor-pointer transition-colors ${
                          selectedRow ? 'bg-primary-50/70' : 'hover:bg-background-50'
                        }`}
                      >
                        <td className="px-4 py-3 align-top">
                          <div className="font-semibold text-foreground-900">{item.name}</div>
                          <div className="text-xs text-foreground-500 mt-0.5">
                            {item.application_name}
                            {item.template_name ? ` · ${item.template_name}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top whitespace-nowrap font-mono text-xs">
                          {item.cron_expression}
                          <div className="text-[10px] text-foreground-400 mt-0.5">{item.timezone}</div>
                        </td>
                        <td className="px-3 py-3 align-top max-w-[220px]">
                          <div className="text-xs truncate" title={item.recipients_to.join(', ')}>
                            <span className="text-foreground-400">To</span> {item.recipients_to.join(', ') || '—'}
                          </div>
                          <div className="text-xs truncate mt-0.5" title={item.recipients_cc.join(', ')}>
                            <span className="text-foreground-400">Cc</span> {item.recipients_cc.join(', ') || '—'}
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <span className={`${statusChipClass(item.daily_status)} capitalize`}>
                            {item.daily_status_label}
                          </span>
                          {(item.failure_reason || item.today_run?.error_message) && (
                            <div
                              className="mt-1 text-[11px] text-rose-700 line-clamp-2"
                              title={item.failure_reason || item.today_run?.error_message || ''}
                            >
                              {item.failure_reason || item.today_run?.error_message}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 align-top">
                          <button
                            type="button"
                            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                              item.is_active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-border-100 bg-background-50 text-foreground-600'
                            }`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleActive(item, !item.is_active);
                            }}
                            disabled={busy === `toggle-${item.id}`}
                          >
                            {busy === `toggle-${item.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : item.is_active ? (
                              <Pause className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                            {item.is_active ? 'On' : 'Off'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="glass rounded-2xl p-5 min-h-[420px]">
          {!selected ? (
            <EmptyState
              variant="schedules"
              title="Select a schedule"
              description="Pick a row to edit To/Cc, run the scheduler, or inspect cron error logs."
            />
          ) : (
            <div className="space-y-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-foreground-900">{selected.name}</h2>
                    <p className="text-xs text-foreground-500 mt-1">
                      {selected.application_name} · {selected.cron_expression} · {selected.timezone}
                    </p>
                  </div>
                  <span className={`${statusChipClass(selected.daily_status)} capitalize shrink-0`}>
                    {selected.daily_status_label}
                  </span>
                </div>
                {selected.from_email && (
                  <p className="text-xs text-foreground-500 mt-2">From {selected.from_email}</p>
                )}
                {selected.failure_reason && (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    <div className="font-semibold mb-0.5">Not sent — reason</div>
                    {selected.failure_reason}
                  </div>
                )}
                {selected.mail_gate && (
                  <p className="text-[11px] text-foreground-500 mt-2">
                    T-10m gate: {selected.mail_gate.allow_send ? 'allow send' : 'blocked'} · mirror{' '}
                    {selected.mail_gate.mirror_item_count} · snapshot{' '}
                    {selected.mail_gate.snapshot_item_count}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <label className="block">
                  <span className="text-xs font-semibold text-foreground-600">To</span>
                  <textarea
                    className="field-input mt-1 !h-20 w-full resize-y font-mono text-xs"
                    value={toText}
                    onChange={(e) => setToText(e.target.value)}
                    placeholder="user@company.com, lead@company.com"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-foreground-600">Cc</span>
                  <textarea
                    className="field-input mt-1 !h-16 w-full resize-y font-mono text-xs"
                    value={ccText}
                    onChange={(e) => setCcText(e.target.value)}
                    placeholder="ops@company.com"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-foreground-600">Bcc</span>
                  <textarea
                    className="field-input mt-1 !h-14 w-full resize-y font-mono text-xs"
                    value={bccText}
                    onChange={(e) => setBccText(e.target.value)}
                    placeholder="audit@company.com"
                  />
                </label>
                <Button size="sm" onClick={() => void saveRecipients()} loading={busy === 'save'}>
                  Save email lists
                </Button>
              </div>

              <div className="border-t border-border-100 pt-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-foreground-500">
                  Run scheduler
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => void runNow('live')}
                    loading={busy === 'run-live'}
                    leftIcon={<Send className="w-3.5 h-3.5" />}
                  >
                    Run now (live To/Cc)
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void toggleActive(selected, !selected.is_active)}
                    loading={busy === `toggle-${selected.id}`}
                    leftIcon={selected.is_active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  >
                    {selected.is_active ? 'Turn cron off' : 'Turn cron on'}
                  </Button>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    value={testRecipient}
                    onChange={(e) => setTestRecipient(e.target.value)}
                    placeholder="test@company.com"
                    className="!h-10"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void runNow('test')}
                    loading={busy === 'run-test'}
                  >
                    Test send
                  </Button>
                </div>
              </div>

              <div className="border-t border-border-100 pt-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-foreground-500">
                    Error / run log
                  </div>
                  {selected.daily_status === 'failed_to_send' && (
                    <Button size="sm" variant="ghost" onClick={() => void downloadReport(true)}>
                      <Download className="w-3.5 h-3.5" />
                      Failure CSV
                    </Button>
                  )}
                </div>
                {logsLoading ? (
                  <div className="flex items-center gap-2 text-xs text-foreground-500 py-6">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Loading logs…
                  </div>
                ) : logs.length === 0 ? (
                  <p className="text-xs text-foreground-500 py-4">No report runs logged for this schedule yet.</p>
                ) : (
                  <ul className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                    {logs.map((log) => (
                      <li
                        key={log.report_run_id}
                        className="rounded-xl border border-border-100 bg-background-50/80 px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`${statusChipClass(log.daily_status)} capitalize`}>
                            {log.daily_status_label}
                          </span>
                          <span className="text-[10px] text-foreground-400 tabular-nums">
                            {log.completed_at || log.scheduled_at
                              ? new Date(String(log.completed_at || log.scheduled_at)).toLocaleString()
                              : '—'}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] font-mono text-foreground-500 truncate">
                          {log.report_run_id}
                        </div>
                        {log.error_message ? (
                          <div className="mt-1 text-xs text-rose-700 whitespace-pre-wrap break-words">
                            {log.error_message}
                          </div>
                        ) : (
                          <div className="mt-1 text-xs text-emerald-700 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            {log.status}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
