import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import Layout from '@/components/feature/Layout';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { GlassCard } from '@/components/ui/GlassCard';
import { useAuth } from '@/hooks/AuthContext';
import {
  approveDeployRequest,
  createDeployRequest,
  loadDeployRequests,
  previewDeployCommit,
  rejectDeployRequest,
  type DeployPreview,
  type DeployRequest,
  type DeployTarget,
} from '@/services/deployRequestsApi';

const TARGETS: Array<{ id: DeployTarget; label: string }> = [
  { id: 'backend-and-admin', label: 'Backend API + Admin UI' },
  { id: 'backend-api', label: 'Backend API' },
  { id: 'admin-ui', label: 'Admin UI' },
  { id: 'schedule-runner', label: 'Schedule runner' },
  { id: 'all', label: 'Backend + Admin UI + schedule runner' },
];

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
  if (status === 'DEPLOYED') return 'chip-success';
  if (status === 'REJECTED' || status === 'DEPLOY_FAILED') return 'chip-warn';
  return 'chip-muted';
}

export default function DeployRequestsPage() {
  const { isAdmin, user } = useAuth();
  const [items, setItems] = useState<DeployRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [target, setTarget] = useState<DeployTarget>('backend-and-admin');
  const [commitSha, setCommitSha] = useState('main');
  const [summary, setSummary] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<DeployPreview | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await loadDeployRequests();
    setItems(result.items);
    setError(result.error || '');
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pending = useMemo(() => items.filter((item) => item.status === 'PENDING').length, [items]);

  const loadPreview = async () => {
    setError('');
    const result = await previewDeployCommit(commitSha || 'main');
    if (result.error || !result.preview) {
      setPreview(null);
      setError(result.error || 'Could not read that commit');
      return;
    }
    setPreview(result.preview);
    if (!summary.trim()) setSummary(result.preview.message || '');
  };

  const submit = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    const result = await createDeployRequest({
      target,
      commit_sha: commitSha || 'main',
      change_summary: summary,
      reason,
    });
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setMessage('Deploy request sent. An Admin must approve it before anything is deployed.');
    setReason('');
    await load();
  };

  const approve = async (id: string) => {
    setSaving(true);
    setError('');
    const result = await approveDeployRequest(id);
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setMessage(
      result.item?.status === 'DEPLOY_FAILED'
        ? result.item.deploy_error || 'Approval saved, but deploy did not start.'
        : 'Approved. Deploy started automatically.',
    );
    await load();
  };

  const reject = async (id: string) => {
    setSaving(true);
    setError('');
    const result = await rejectDeployRequest(id);
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setMessage('Deploy request rejected.');
    await load();
  };

  return (
    <Layout breadcrumbs={[{ label: 'Home', path: '/applications' }, { label: 'Deploy requests' }]}>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h1 className="page-title">Deploy requests</h1>
          <p className="text-sm text-foreground-500 mt-1">
            Anyone can ask for a deploy. Only an Admin approval starts Cloud Build.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void load()} leftIcon={<RefreshCw className="w-3.5 h-3.5" />}>
          Refresh
        </Button>
      </div>

      {error && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{error}</div>}
      {message && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">{message}</div>}

      <GlassCard className="p-4 mb-5">
        <h2 className="text-sm font-semibold text-foreground-900 mb-3">Request a deploy</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="text-xs text-foreground-600">
            Target
            <select
              className="mt-1 w-full h-10 rounded-lg border border-background-300 bg-white px-3 text-sm"
              value={target}
              onChange={(event) => setTarget(event.target.value as DeployTarget)}
            >
              {TARGETS.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-foreground-600">
            Commit on main
            <div className="mt-1 flex gap-2">
              <Input value={commitSha} onChange={(event) => setCommitSha(event.target.value)} placeholder="main or SHA" />
              <Button variant="secondary" size="sm" onClick={() => void loadPreview()}>Preview</Button>
            </div>
          </label>
        </div>
        <label className="block text-xs text-foreground-600 mt-3">
          What changed
          <textarea
            className="mt-1 w-full min-h-[88px] rounded-lg border border-background-300 bg-white px-3 py-2 text-sm"
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder="Describe the code and report changes in this deploy"
          />
        </label>
        <label className="block text-xs text-foreground-600 mt-3">
          Why deploy now
          <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Optional reason" />
        </label>
        {preview && (
          <div className="mt-3 rounded-lg border border-background-200 bg-background-50 px-3 py-2 text-xs text-foreground-700">
            <p className="font-semibold">{preview.short_sha} · {preview.message}</p>
            {preview.files.length > 0 && <p className="mt-1 break-words">{preview.files.join(', ')}</p>}
          </div>
        )}
        <div className="mt-3">
          <Button onClick={() => void submit()} disabled={saving || summary.trim().length < 8}>
            Send request as {user?.name || user?.email || 'signed-in user'}
          </Button>
        </div>
      </GlassCard>

      <div className="mb-3 flex items-center gap-2">
        <span className="chip-muted">Pending {pending}</span>
        {!isAdmin && <span className="text-xs text-foreground-500">Admin approval is required before deploy.</span>}
      </div>

      {loading ? (
        <p className="text-sm text-foreground-500">Loading deploy requests…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-foreground-500">No deploy requests yet.</p>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <section key={item.id} className="surface p-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={statusClass(item.status)}>{item.status.replace('_', ' ')}</span>
                    <span className="text-sm font-semibold text-foreground-900">{item.target}</span>
                    <span className="text-xs text-foreground-500">{item.commit_sha}</span>
                  </div>
                  <p className="text-xs text-foreground-600 mt-1">
                    Requested by {item.requested_by_name || item.requested_by_email} · {formatWhen(item.requested_at)}
                  </p>
                  <p className="text-sm text-foreground-800 mt-2 whitespace-pre-wrap">{item.change_summary}</p>
                  {item.reason && <p className="text-xs text-foreground-500 mt-1">Reason: {item.reason}</p>}
                  {item.reviewed_by_email && (
                    <p className="text-xs text-foreground-500 mt-1">
                      Reviewed by {item.reviewed_by_name || item.reviewed_by_email} · {formatWhen(item.reviewed_at)}
                    </p>
                  )}
                  {item.deploy_error && <p className="text-xs text-amber-900 mt-1">{item.deploy_error}</p>}
                  {item.cloud_build_id && <p className="text-xs text-foreground-500 mt-1">Cloud Build {item.cloud_build_id}</p>}
                </div>
                {isAdmin && (item.status === 'PENDING' || item.status === 'DEPLOY_FAILED') && (
                  <div className="flex items-center gap-2">
                    <Button size="sm" onClick={() => void approve(item.id)} disabled={saving} leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}>
                      Approve and deploy
                    </Button>
                    {item.status === 'PENDING' && (
                      <Button size="sm" variant="secondary" onClick={() => void reject(item.id)} disabled={saving} leftIcon={<XCircle className="w-3.5 h-3.5" />}>
                        Reject
                      </Button>
                    )}
                  </div>
                )}
                {item.status === 'DEPLOYING' && (
                  <span className="inline-flex items-center gap-1 text-xs text-foreground-500">
                    <ShieldCheck className="w-3.5 h-3.5" /> Deploy running
                  </span>
                )}
              </div>
            </section>
          ))}
        </div>
      )}
    </Layout>
  );
}
