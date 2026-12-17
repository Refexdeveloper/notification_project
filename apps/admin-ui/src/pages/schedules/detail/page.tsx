import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Send } from 'lucide-react';
import Layout from '@/components/feature/Layout';
import type { KissflowApplication } from '@/mocks/applications';
import type { ReportScheduler } from '@/stores/reportSchedulers';
import { loadApplicationsFromBackend } from '@/services/applicationsApi';
import {
  describeBackendSchedule,
  loadScheduleHistoryFromBackend,
  loadSchedulesFromBackend,
  sendScheduleNowOnBackend,
  type ScheduleHistoryItem,
} from '@/services/reportsApi';
import { Button } from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import BackendScheduleEditor from '@/pages/applications/detail/components/BackendScheduleEditor';
import ScheduleHistoryPanel from '@/pages/schedules/components/ScheduleHistoryPanel';

function emailList(values: string[]): string {
  return values.length ? values.join(', ') : 'None';
}

export default function ScheduleDetailPage() {
  const { scheduleId = '' } = useParams();
  const navigate = useNavigate();
  const [app, setApp] = useState<KissflowApplication | null>(null);
  const [schedule, setSchedule] = useState<ReportScheduler | null>(null);
  const [history, setHistory] = useState<ScheduleHistoryItem[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [sendModal, setSendModal] = useState<{ resend: boolean; reportRunId?: string } | null>(null);
  const [sending, setSending] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    const appsResult = await loadApplicationsFromBackend();
    const apps = appsResult.applications || [];
    const results = await Promise.all(apps.map((item) => loadSchedulesFromBackend(item)));
    let foundApp: KissflowApplication | null = null;
    let found: ReportScheduler | null = null;
    results.forEach((result, i) => {
      const match = result.schedulers.find((row) => row.id === scheduleId);
      if (match) {
        found = match;
        foundApp = apps[i];
      }
    });
    setApp(foundApp);
    setSchedule(found);
    if (!found) setError(appsResult.error || 'Schedule not found.');
    setLoading(false);
    if (found && foundApp) {
      setHistoryLoading(true);
      const hist = await loadScheduleHistoryFromBackend(foundApp, found.id);
      setHistory(hist.items);
      setHistoryError(hist.error || '');
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Load once per schedule id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleId]);

  const statusChip = useMemo(
    () => (schedule?.status === 'active' ? 'chip-success' : 'chip-muted'),
    [schedule?.status],
  );

  const confirmSend = async () => {
    if (!schedule || !app || !sendModal) return;
    setSending(true);
    setActionError('');
    setActionMessage('');
    const result = await sendScheduleNowOnBackend(app, schedule.id, {
      resend: sendModal.resend,
      reportRunId: sendModal.reportRunId,
    });
    setSending(false);
    setSendModal(null);
    if (!result.ok) {
      setActionError(result.error || 'Send failed');
      return;
    }
    setActionMessage(result.message || 'Send started.');
    window.setTimeout(() => {
      void loadScheduleHistoryFromBackend(app, schedule.id).then((hist) => {
        setHistory(hist.items);
        setHistoryError(hist.error || '');
      });
    }, 8000);
  };

  return (
    <Layout
      breadcrumbs={[
        { label: 'Schedules', path: '/schedules' },
        { label: schedule?.name || 'Schedule' },
      ]}
    >
      <button
        type="button"
        onClick={() => navigate('/schedules')}
        className="inline-flex items-center gap-1.5 text-sm text-foreground-600 hover:text-foreground-900 cursor-pointer mb-4"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to schedules
      </button>

      {loading ? (
        <div className="surface p-8 text-center text-sm text-foreground-500">Loading schedule…</div>
      ) : !schedule || !app ? (
        <div className="surface p-8 text-center text-sm text-foreground-500">{error || 'Schedule not found.'}</div>
      ) : (
        <div className="space-y-4">
          <div className="surface p-5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className="text-xs text-foreground-500">{app.displayName || app.name}</p>
                <h1 className="page-title mt-1">{schedule.name}</h1>
                <p className="text-sm text-foreground-600 mt-1">{describeBackendSchedule(schedule)}</p>
              </div>
              <span className={`${statusChip} capitalize`}>{schedule.status}</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4 text-sm">
              <p><span className="font-semibold text-foreground-700">From:</span> {schedule.fromEmail || 'None'}</p>
              <p>
                <span className="font-semibold text-foreground-700">Template:</span>{' '}
                {schedule.templateId ? (
                  <Link
                    to={`/templates/${encodeURIComponent(schedule.templateId)}?app=${encodeURIComponent(schedule.applicationId)}`}
                    className="text-primary-700 hover:underline"
                  >
                    {schedule.templateName}
                  </Link>
                ) : (
                  schedule.templateName
                )}
              </p>
              <p className="md:col-span-2 break-words"><span className="font-semibold text-foreground-700">To:</span> {emailList(schedule.recipients)}</p>
              <p className="break-words"><span className="font-semibold text-foreground-700">Cc:</span> {emailList(schedule.cc)}</p>
              <p className="break-words"><span className="font-semibold text-foreground-700">Bcc:</span> {emailList(schedule.bcc || [])}</p>
            </div>

            <div className="mt-4">
              <Button
                size="sm"
                onClick={() => setSendModal({ resend: false })}
                leftIcon={<Send className="w-3.5 h-3.5" />}
                disabled={sending}
              >
                Send now
              </Button>
            </div>
          </div>

          {actionError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{actionError}</div>
          )}
          {actionMessage && (
            <div className="rounded-lg border border-accent-200 bg-accent-50 px-4 py-3 text-sm text-accent-800">{actionMessage}</div>
          )}

          <BackendScheduleEditor
            app={app}
            schedule={schedule}
            onUpdated={() => {
              void load();
            }}
            onClose={() => navigate('/schedules')}
            onDeleted={() => navigate('/schedules')}
          />

          <ScheduleHistoryPanel
            items={history}
            loading={historyLoading}
            error={historyError}
            sending={sending}
            onResend={(item) => setSendModal({ resend: true, reportRunId: item.report_run_id })}
          />
        </div>
      )}

      <Modal open={Boolean(sendModal)} onClose={() => !sending && setSendModal(null)} className="max-w-md">
        <div className="px-6 py-5 border-b border-background-200/70">
          <h2 className="text-lg font-heading font-semibold text-foreground-950">
            {sendModal?.resend ? 'Resend report' : 'Send now'}
          </h2>
        </div>
        <div className="px-6 py-4 space-y-2 text-sm">
          <p><span className="font-semibold">From:</span> {schedule?.fromEmail || 'None'}</p>
          <p><span className="font-semibold">To:</span> {emailList(schedule?.recipients || [])}</p>
          <p><span className="font-semibold">Cc:</span> {emailList(schedule?.cc || [])}</p>
          <p><span className="font-semibold">Bcc:</span> {emailList(schedule?.bcc || [])}</p>
        </div>
        <div className="px-6 py-4 flex items-center justify-end gap-2.5 bg-background-50/40">
          <Button type="button" variant="ghost" disabled={sending} onClick={() => setSendModal(null)}>
            Cancel
          </Button>
          <Button type="button" loading={sending} onClick={() => void confirmSend()}>
            {sendModal?.resend ? 'Resend' : 'Send now'}
          </Button>
        </div>
      </Modal>
    </Layout>
  );
}
