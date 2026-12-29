import { AlertTriangle, CheckCircle2, Clock3, RotateCcw } from 'lucide-react';
import type { ScheduleHistoryItem } from '@/services/reportsApi';
import { Button } from '@/components/ui/Button';

function formatWhen(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusClass(status: string): string {
  if (status === 'delivered') return 'chip-success';
  if (status === 'failed' || status === 'partial') return 'chip-warn';
  if (status === 'skipped') return 'chip-muted';
  return 'chip-muted';
}

interface ScheduleHistoryPanelProps {
  items: ScheduleHistoryItem[];
  loading: boolean;
  error?: string;
  sending: boolean;
  onResend: (item: ScheduleHistoryItem) => void;
}

export default function ScheduleHistoryPanel({
  items,
  loading,
  error,
  sending,
  onResend,
}: ScheduleHistoryPanelProps) {
  return (
    <div className="rounded-xl border border-background-200 bg-white px-4 py-4">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div>
          <h4 className="text-sm font-semibold text-foreground-900">Send history</h4>
        </div>
      </div>

      {error && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-foreground-500">Loading history…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-foreground-500">No sends recorded for this schedule yet.</p>
      ) : (
        <ul className="space-y-2.5">
          {items.map((item) => {
            const failed = item.status === 'failed' || item.status === 'partial';
            const sentSnapshot = item.status === 'delivered' && Boolean(item.error_message);
            return (
              <li
                key={item.report_run_id}
                className={`rounded-lg border px-3 py-2.5 ${
                  failed ? 'border-amber-200 bg-amber-50/70' : 'border-background-200 bg-background-50/40'
                }`}
              >
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {failed ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                      ) : item.status === 'delivered' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Clock3 className="w-3.5 h-3.5 text-foreground-400" />
                      )}
                      <span className={`${statusClass(item.status)} capitalize`}>{item.status}</span>
                      {item.recovered && <span className="chip-muted">Later send succeeded</span>}
                      {sentSnapshot && <span className="chip-warn">Sent last snapshot</span>}
                      <span className="text-xs text-foreground-600">{formatWhen(item.sent_at)}</span>
                    </div>
                    {(failed || item.status === 'skipped') && item.reason && (
                      <p className="text-xs text-amber-950 mt-1.5 break-words">
                        Reason: {item.reason}
                      </p>
                    )}
                    {sentSnapshot && (
                      <p className="text-xs text-amber-900 mt-1.5 break-words">
                        Log: {item.error_message}
                      </p>
                    )}
                    {item.recipients.length > 0 && (
                      <p className="text-[11px] text-foreground-500 mt-1 break-words">
                        {item.recipients.map((row) => row.email).join(', ')}
                      </p>
                    )}
                  </div>
                  {item.can_resend && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={sending}
                      onClick={() => onResend(item)}
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                    >
                      Resend
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
