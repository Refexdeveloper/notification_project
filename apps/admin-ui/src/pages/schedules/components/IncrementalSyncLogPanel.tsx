import { AlertTriangle, CheckCircle2, Clock3 } from 'lucide-react';
import type { IncrementalSyncLogItem } from '@/services/reportsApi';

type LogFilter = 'all' | 'success' | 'failed';

function formatWhen(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusClass(status: string): string {
  if (status === 'success') return 'chip-success';
  if (status === 'failed') return 'chip-warn';
  return 'chip-muted';
}

interface IncrementalSyncLogPanelProps {
  items: IncrementalSyncLogItem[];
  loading: boolean;
  error?: string;
  filter: LogFilter;
  onFilter: (next: LogFilter) => void;
  appName: (applicationId?: string | null, fallback?: string | null) => string;
  hideSummary?: boolean;
}

export default function IncrementalSyncLogPanel({
  items,
  loading,
  error,
  filter,
  onFilter,
  appName,
  hideSummary = false,
}: IncrementalSyncLogPanelProps) {
  const visible = items.filter((item) => filter === 'all' || item.status === filter);
  const successCount = items.filter((item) => item.status === 'success').length;
  const failedCount = items.filter((item) => item.status === 'failed').length;

  return (
    <section className={hideSummary ? '' : 'surface p-4 mb-5'}>
      {!hideSummary && (
        <>
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground-900">Incremental sync logs</h2>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="chip-success">Success {successCount}</span>
              <span className={failedCount ? 'chip-warn' : 'chip-muted'}>Failed {failedCount}</span>
            </div>
          </div>

          <div className="flex items-center gap-1 glass rounded-[14px] p-1 self-start mb-3 w-fit">
            {([
              ['all', 'All'],
              ['success', 'Success'],
              ['failed', 'Failed'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onFilter(id)}
                className={`h-8 px-3 rounded-[10px] text-xs font-semibold cursor-pointer ${
                  filter === id ? 'bg-primary-600 text-white' : 'text-foreground-600 hover:bg-background-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}

      {error && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-foreground-500">Loading incremental sync logs…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-foreground-500">
          {filter === 'failed' ? 'No failed incremental sync in this list.' : 'No incremental sync logs yet.'}
        </p>
      ) : (
        <ul className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
          {visible.map((item) => {
            const failed = item.status === 'failed';
            return (
              <li
                key={`${item.source}-${item.id}`}
                className={`rounded-lg border px-3 py-2.5 ${
                  failed ? 'border-amber-200 bg-amber-50/70' : 'border-background-200 bg-background-50/40'
                }`}
              >
                <div className="flex items-start gap-2">
                  {failed ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 mt-0.5 shrink-0" />
                  ) : item.status === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 mt-0.5 shrink-0" />
                  ) : (
                    <Clock3 className="w-3.5 h-3.5 text-foreground-400 mt-0.5 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`${statusClass(item.status)} capitalize`}>{item.status}</span>
                      <span className="text-xs font-semibold text-foreground-800">{item.kind}</span>
                      <span className="text-[11px] text-foreground-500">{formatWhen(item.completed_at || item.started_at)}</span>
                    </div>
                    <p className="text-xs text-foreground-600 mt-1 break-words">
                      {appName(item.application_id, item.application_name)}
                      {item.process_id ? ` · ${item.process_id}` : ''}
                      {typeof item.item_count === 'number' ? ` · ${item.item_count} records` : ''}
                    </p>
                    {item.skipped && item.skip_reason && (
                      <p className="text-[11px] text-foreground-500 mt-1">Skipped: {item.skip_reason}</p>
                    )}
                    {failed && (
                      <p className="text-xs text-amber-950 mt-1 break-words">
                        Reason: {item.reason || 'Sync failed. No detailed error was stored.'}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
