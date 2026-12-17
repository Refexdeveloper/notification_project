import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Mail,
  Search,
} from 'lucide-react';
import Layout from '@/components/feature/Layout';
import type { KissflowApplication } from '@/mocks/applications';
import type { ReportScheduler } from '@/stores/reportSchedulers';
import { loadApplicationsFromBackend, resolveBackendApplicationId } from '@/services/applicationsApi';
import {
  describeBackendSchedule,
  loadScheduleHistoryFromBackend,
  loadSchedulesFromBackend,
  type ScheduleHistoryItem,
} from '@/services/reportsApi';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';

type StatusFilter = 'all' | 'active' | 'paused';

const statusChip = (status: ReportScheduler['status']) =>
  status === 'active' ? 'chip-success' : 'chip-muted';

function emailList(values: string[]): string {
  return values.length ? values.join(', ') : 'None';
}

function lastStatusLabel(item?: ScheduleHistoryItem | null): string {
  if (!item) return 'No send yet';
  if (item.status === 'delivered') return 'Last send delivered';
  if (item.status === 'failed' || item.status === 'partial') {
    return item.recovered ? 'Earlier send failed' : 'Last send failed';
  }
  return 'Send in progress';
}

/** Application-grouped schedule board: timings, recipients, template, history, send now. */
export default function SchedulesPage() {
  const navigate = useNavigate();
  const [apps, setApps] = useState<KissflowApplication[]>([]);
  const [schedules, setSchedules] = useState<ReportScheduler[]>([]);
  const [historyById, setHistoryById] = useState<Record<string, ScheduleHistoryItem[]>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [openApps, setOpenApps] = useState<Record<string, boolean>>({});

  const reloadSchedules = async (list = apps) => {
    const results = await Promise.all(list.map((app) => loadSchedulesFromBackend(app)));
    const all: ReportScheduler[] = [];
    const errors: string[] = [];
    results.forEach((result, i) => {
      all.push(...result.schedulers);
      if (result.error) errors.push(`${list[i].displayName || list[i].name}: ${result.error}`);
    });
    all.sort((a, b) => a.name.localeCompare(b.name));
    setSchedules(all);
    return { all, errors };
  };

  const loadHistoryFor = async (list: ReportScheduler[], appList: KissflowApplication[]) => {
    const appById = new Map(appList.map((app) => [app.id, app]));
    const next: Record<string, ScheduleHistoryItem[]> = {};
    await Promise.all(
      list.map(async (schedule) => {
        const app = appById.get(schedule.applicationId);
        if (!app) return;
        const result = await loadScheduleHistoryFromBackend(app, schedule.id);
        next[schedule.id] = result.items;
      }),
    );
    setHistoryById(next);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    loadApplicationsFromBackend().then(async (appsResult) => {
      if (cancelled) return;
      const list = appsResult.applications || [];
      setApps(list);
      setOpenApps(Object.fromEntries(list.map((app) => [app.id, true])));
      const { all, errors } = await reloadSchedules(list);
      if (cancelled) return;
      if (appsResult.error) errors.unshift(appsResult.error);
      setLoadError(errors.join(' · '));
      setLoading(false);
      void loadHistoryFor(all, list);
    });
    return () => {
      cancelled = true;
    };
    // Initial load only. Later refreshes call reloadSchedules / loadHistoryFor directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const appById = useMemo(() => new Map(apps.map((a) => [a.id, a])), [apps]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schedules.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      const appName = appById.get(s.applicationId)?.displayName || appById.get(s.applicationId)?.name || '';
      return [s.name, s.templateName, appName, ...s.recipients, ...s.cc, ...(s.bcc || [])]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [schedules, search, statusFilter, appById]);

  const grouped = useMemo(() => {
    const byApp = new Map<string, ReportScheduler[]>();
    filtered.forEach((schedule) => {
      const list = byApp.get(schedule.applicationId) || [];
      list.push(schedule);
      byApp.set(schedule.applicationId, list);
    });
    const withSchedules = new Set(schedules.map((s) => s.applicationId));
    const uniqueApps: KissflowApplication[] = [];
    const seenBackend = new Map<string, number>();
    apps.forEach((app) => {
      const key = resolveBackendApplicationId(app);
      const existingIndex = seenBackend.get(key);
      if (existingIndex == null) {
        seenBackend.set(key, uniqueApps.length);
        uniqueApps.push(app);
        return;
      }
      const existing = uniqueApps[existingIndex];
      if (!withSchedules.has(existing.id) && withSchedules.has(app.id)) {
        uniqueApps[existingIndex] = app;
      }
    });
    return uniqueApps
      .map((app) => ({
        app,
        schedules: byApp.get(app.id) || [],
      }))
      .filter((group) => group.schedules.length > 0 || (!search.trim() && statusFilter === 'all' && !withSchedules.size));
  }, [apps, filtered, schedules, search, statusFilter]);

  return (
    <Layout breadcrumbs={[{ label: 'Home', path: '/applications' }, { label: 'Schedules' }]}>
      <div className="mb-6">
        <h1 className="page-title">Schedules</h1>
      </div>

      {loadError && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 break-words">
          {loadError}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4 flex-wrap">
        <div className="w-full sm:flex-1 sm:max-w-sm">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search application, schedule, template or email…"
            leftSlot={<Search className="w-4 h-4" />}
          />
        </div>
        <div className="flex items-center gap-1 glass rounded-[14px] p-1 self-start">
          {(['all', 'active', 'paused'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold capitalize cursor-pointer ${
                statusFilter === s ? 'bg-primary-600 text-white' : 'text-foreground-600 hover:bg-background-50'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
          {loading ? (
            <div className="surface p-8 text-center text-sm text-foreground-500">Loading schedules…</div>
          ) : grouped.length === 0 ? (
            <EmptyState
              variant="schedules"
              title={schedules.length ? 'No schedules for this filter' : 'No schedules yet'}
              description="Create a schedule from the application page."
            />
          ) : (
            grouped.map(({ app, schedules: appSchedules }) => {
              const open = openApps[app.id] !== false;
              return (
                <section key={app.id} className="surface overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setOpenApps((prev) => ({ ...prev, [app.id]: !open }))}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer hover:bg-background-50"
                  >
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-foreground-900 break-words">
                        {app.displayName || app.name}
                      </h2>
                      <p className="text-[11px] text-foreground-500">
                        {appSchedules.length} schedule{appSchedules.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    {open ? <ChevronDown className="w-4 h-4 text-foreground-400" /> : <ChevronRight className="w-4 h-4 text-foreground-400" />}
                  </button>
                  {open && (
                    <div className="border-t border-background-200 divide-y divide-background-200">
                      {appSchedules.length === 0 ? (
                        <p className="px-4 py-3 text-xs text-foreground-500">No schedules on this application.</p>
                      ) : (
                        appSchedules.map((schedule) => {
                          const latest = (historyById[schedule.id] || [])[0] || null;
                          return (
                            <div
                              key={schedule.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => navigate(`/schedules/${encodeURIComponent(schedule.id)}`)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  navigate(`/schedules/${encodeURIComponent(schedule.id)}`);
                                }
                              }}
                              className="w-full text-left px-4 py-3 hover:bg-background-50 cursor-pointer"
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <span className="icon-well shrink-0">
                                  <CalendarClock className="w-4 h-4" />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h3 className="text-sm font-semibold text-foreground-900 break-words">{schedule.name}</h3>
                                    <span className={`${statusChip(schedule.status)} capitalize`}>{schedule.status}</span>
                                    <span className={latest?.status === 'failed' && !latest.recovered ? 'chip-warn' : 'chip-muted'}>
                                      {lastStatusLabel(latest)}
                                    </span>
                                  </div>
                                  <p className="text-xs text-foreground-600 mt-1">{describeBackendSchedule(schedule)}</p>
                                  <p className="text-[11px] text-foreground-500 mt-1 break-words">
                                    From: {schedule.fromEmail || 'None'}
                                  </p>
                                  <p className="text-[11px] text-foreground-500 break-words">
                                    To: {emailList(schedule.recipients)}
                                  </p>
                                  <p className="text-[11px] text-foreground-500 break-words">
                                    Cc: {emailList(schedule.cc)} · Bcc: {emailList(schedule.bcc || [])}
                                  </p>
                                  <p className="text-[11px] mt-1 flex items-center gap-1.5 flex-wrap">
                                    <Mail className="w-3 h-3 text-foreground-400" />
                                    {schedule.templateId ? (
                                      <Link
                                        to={`/templates/${encodeURIComponent(schedule.templateId)}?app=${encodeURIComponent(schedule.applicationId)}`}
                                        onClick={(e) => e.stopPropagation()}
                                        className="text-primary-700 hover:underline"
                                      >
                                        {schedule.templateName}
                                      </Link>
                                    ) : (
                                      <span className="text-foreground-500">{schedule.templateName}</span>
                                    )}
                                  </p>
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </section>
              );
            })
          )}
      </div>
    </Layout>
  );
}
