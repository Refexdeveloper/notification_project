import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import Layout from '@/components/feature/Layout';
import { Button } from '@/components/ui/Button';
import type { KissflowApplication } from '@/mocks/applications';
import { loadApplicationsFromBackend, resolveBackendApplicationId } from '@/services/applicationsApi';
import {
  loadIncrementalSyncLogsFromBackend,
  type IncrementalSyncLogItem,
} from '@/services/reportsApi';
import IncrementalSyncLogPanel from '@/pages/schedules/components/IncrementalSyncLogPanel';

type LogFilter = 'all' | 'success' | 'failed';
type SourceFilter = 'all' | 'hourly_incremental' | 'midnight_record_sync' | 'mirror' | 'schedule_ingest';

function appKey(item: IncrementalSyncLogItem): string {
  return String(item.application_id || item.application_name || 'all-applications');
}

export default function SyncLogsPage() {
  const [apps, setApps] = useState<KissflowApplication[]>([]);
  const [items, setItems] = useState<IncrementalSyncLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<LogFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [openApps, setOpenApps] = useState<Record<string, boolean>>({});

  const load = async () => {
    setLoading(true);
    setError('');
    const [appsResult, logs] = await Promise.all([
      loadApplicationsFromBackend(),
      loadIncrementalSyncLogsFromBackend('production', 300),
    ]);
    const list = appsResult.applications || [];
    setApps(list);
    setItems(logs.items);
    setError(logs.error || appsResult.error || '');
    setOpenApps((prev) => {
      const next = { ...prev };
      list.forEach((app) => {
        if (next[app.id] == null) next[app.id] = true;
      });
      if (next['all-applications'] == null) next['all-applications'] = true;
      return next;
    });
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const appName = (applicationId?: string | null, fallback?: string | null) => {
    if (!applicationId) return fallback || 'All applications';
    const match = apps.find(
      (app) =>
        app.id === applicationId
        || app.appId === applicationId
        || resolveBackendApplicationId(app) === applicationId,
    );
    return match?.displayName || match?.name || fallback || applicationId;
  };

  const visibleItems = useMemo(
    () => items.filter((item) => sourceFilter === 'all' || item.source === sourceFilter),
    [items, sourceFilter],
  );

  const latestMirrorAt = useMemo(() => {
    const stamps = items
      .filter((item) => item.source === 'mirror')
      .map((item) => new Date(item.completed_at || item.started_at || 0).getTime())
      .filter((value) => Number.isFinite(value) && value > 0);
    return stamps.length ? Math.max(...stamps) : 0;
  }, [items]);

  const groups = useMemo(() => {
    const byApp = new Map<string, IncrementalSyncLogItem[]>();
    visibleItems.forEach((item) => {
      const key = appKey(item);
      const list = byApp.get(key) || [];
      list.push(item);
      byApp.set(key, list);
    });

    const ordered: Array<{ id: string; name: string; items: IncrementalSyncLogItem[] }> = [];
    const seen = new Set<string>();
    apps.forEach((app) => {
      const backendId = resolveBackendApplicationId(app);
      const rows = byApp.get(app.id) || byApp.get(backendId) || byApp.get(app.appId || '') || [];
      if (!rows.length) return;
      const id = app.id;
      if (seen.has(id)) return;
      seen.add(id);
      seen.add(backendId);
      ordered.push({
        id,
        name: app.displayName || app.name,
        items: rows,
      });
    });

    byApp.forEach((rows, key) => {
      if (seen.has(key)) return;
      ordered.push({
        id: key,
        name: appName(rows[0]?.application_id, rows[0]?.application_name),
        items: rows,
      });
    });

    return ordered;
  }, [apps, visibleItems]);

  const successCount = visibleItems.filter((item) => item.status === 'success').length;
  const failedCount = visibleItems.filter((item) => item.status === 'failed').length;
  const mirrorStale = !latestMirrorAt || Date.now() - latestMirrorAt > 7 * 24 * 60 * 60 * 1000;

  return (
    <Layout breadcrumbs={[{ label: 'Home', path: '/applications' }, { label: 'Sync logs' }]}>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h1 className="page-title">Sync logs</h1>
          <p className="text-sm text-foreground-500 mt-1">
            Hourly incremental sync, midnight stored-record catch-up, schedule ingest, and mirror DB runs.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void load()}
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
        >
          Refresh
        </Button>
      </div>

      {mirrorStale && (
        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          Mirror DB sync is retired for scheduled mail. Last mirror log
          {latestMirrorAt ? ` was ${new Date(latestMirrorAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}` : ' is not in this list'}.
          Hourly and midnight jobs now store Kissflow records in PostgreSQL.
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="chip-success">Success {successCount}</span>
          <span className={failedCount ? 'chip-warn' : 'chip-muted'}>Failed {failedCount}</span>
        </div>
        <div className="flex items-center gap-1 glass rounded-[14px] p-1 self-start">
          {([
            ['all', 'All'],
            ['success', 'Success'],
            ['failed', 'Failed'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold cursor-pointer ${
                filter === id ? 'bg-primary-600 text-white' : 'text-foreground-600 hover:bg-background-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 glass rounded-[14px] p-1 self-start flex-wrap">
          {([
            ['all', 'All sources'],
            ['hourly_incremental', 'Hourly'],
            ['midnight_record_sync', 'Midnight'],
            ['mirror', 'Mirror DB'],
            ['schedule_ingest', 'Ingest'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSourceFilter(id)}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold cursor-pointer ${
                sourceFilter === id ? 'bg-primary-600 text-white' : 'text-foreground-600 hover:bg-background-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-foreground-500">Loading incremental sync logs…</p>
      ) : groups.length === 0 ? (
        <IncrementalSyncLogPanel
          items={[]}
          loading={false}
          error={error}
          filter={filter}
          onFilter={setFilter}
          appName={appName}
        />
      ) : (
        <div className="space-y-4">
          {error && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {error}
            </div>
          )}
          {groups.map((group) => {
            const open = openApps[group.id] !== false;
            const groupFailed = group.items.filter((item) => item.status === 'failed').length;
            const groupSuccess = group.items.filter((item) => item.status === 'success').length;
            return (
              <section key={group.id} className="surface overflow-hidden">
                <button
                  type="button"
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer"
                  onClick={() => setOpenApps((prev) => ({ ...prev, [group.id]: !open }))}
                >
                  <div>
                    <h2 className="text-sm font-semibold text-foreground-900">{group.name}</h2>
                    <p className="text-xs text-foreground-500 mt-0.5">
                      {group.items.length} log{group.items.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="chip-success">Success {groupSuccess}</span>
                    <span className={groupFailed ? 'chip-warn' : 'chip-muted'}>Failed {groupFailed}</span>
                  </div>
                </button>
                {open && (
                  <div className="px-4 pb-4">
                    <IncrementalSyncLogPanel
                      items={group.items}
                      loading={false}
                      filter={filter}
                      onFilter={setFilter}
                      appName={appName}
                      hideSummary
                    />
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </Layout>
  );
}
