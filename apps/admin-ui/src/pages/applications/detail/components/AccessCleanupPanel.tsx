import { useCallback, useEffect, useState } from 'react';
import { Loader2, Sparkles, UserMinus, Users } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  addAccessGroupMembers,
  createAccessGroup,
  deactivateAccessUser,
  fetchAccessCleanupSuggestions,
  type AccessCleanupPayload,
  type AccessCleanupSuggestion,
} from '@/services/accessCleanupApi';

type Props = {
  environment: string;
  applicationId?: string;
  applicationName?: string;
};

export default function AccessCleanupPanel({ environment, applicationId, applicationName }: Props) {
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [payload, setPayload] = useState<AccessCleanupPayload | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupId, setGroupId] = useState('');

  const load = useCallback(async (withAi = false) => {
    setLoading(true);
    setError('');
    const res = await fetchAccessCleanupSuggestions({
      environment,
      applicationId,
      applicationName,
      ai: withAi,
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPayload(res.data);
  }, [applicationId, applicationName, environment]);

  useEffect(() => {
    void load(false);
  }, [load]);

  const confirmDeactivate = async (row: AccessCleanupSuggestion) => {
    if (!row.user_id) {
      setError('Missing Kissflow user id for this row — refresh Access inventory with user details.');
      return;
    }
    if (!window.confirm(`Deactivate ${row.user} (${row.email}) in Kissflow?`)) return;
    setBusyId(row.email);
    setError('');
    setMessage('');
    const res = await deactivateAccessUser({ environment, userId: row.user_id });
    setBusyId(null);
    if (!res.ok) {
      setError(res.error || 'Deactivate failed');
      return;
    }
    setMessage(`Deactivated ${row.email}`);
    void load(false);
  };

  const handleCreateGroup = async () => {
    const name = groupName.trim();
    if (!name) return;
    if (!window.confirm(`Create Kissflow group "${name}"?`)) return;
    setBusyId('create-group');
    const res = await createAccessGroup({ environment, name });
    setBusyId(null);
    if (!res.ok) {
      setError(res.error || 'Create group failed');
      return;
    }
    if (res.groupId) setGroupId(res.groupId);
    setMessage(`Created group ${name}${res.groupId ? ` (${res.groupId})` : ''}`);
  };

  const handleAddSelected = async (row: AccessCleanupSuggestion) => {
    if (!groupId.trim()) {
      setError('Enter or create a group id first.');
      return;
    }
    if (!row.user_id) {
      setError('Missing Kissflow user id for this row.');
      return;
    }
    if (!window.confirm(`Add ${row.email} to group ${groupId}?`)) return;
    setBusyId(`add-${row.email}`);
    const res = await addAccessGroupMembers({
      environment,
      groupId: groupId.trim(),
      userIds: [row.user_id],
    });
    setBusyId(null);
    if (!res.ok) {
      setError(res.error || 'Add member failed');
      return;
    }
    setMessage(`Added ${row.email} to group`);
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#d7e2ef] bg-white px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Cleanup suggestions</h4>
            <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-slate-600">
              Ranked like Drive storage cleanup: no activity ≥3 months, not logged in ≥4 months,
              low app-wise data input. Target {payload?.seat_target ?? 500} activated users.
              Mutations require confirmation and write to Kissflow.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => void load(false)} disabled={loading}>
              Refresh
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void load(true)}
              disabled={loading}
              leftIcon={<Sparkles className="h-3.5 w-3.5" />}
            >
              AI rationale
            </Button>
          </div>
        </div>

        {payload ? (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg bg-[#f5f8fc] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase text-slate-400">Activated</div>
              <div className="text-lg font-semibold tabular-nums">{payload.activated_users}</div>
            </div>
            <div className="rounded-lg bg-[#f5f8fc] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase text-slate-400">Seat target</div>
              <div className="text-lg font-semibold tabular-nums">{payload.seat_target}</div>
            </div>
            <div className="rounded-lg bg-[#fff7ed] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase text-orange-500">Overage</div>
              <div className="text-lg font-semibold tabular-nums text-orange-700">{payload.overage}</div>
            </div>
            <div className="rounded-lg bg-[#f5f8fc] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase text-slate-400">Suggestions</div>
              <div className="text-lg font-semibold tabular-nums">{payload.suggestions.length}</div>
            </div>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2">
          <div>
            <label className="text-[10px] font-semibold uppercase text-slate-400">New group name</label>
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              className="mt-1 block w-48 rounded-md border border-slate-200 px-2 py-1.5 text-[12.5px]"
              placeholder="ITSM_Cleanup_Queue"
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void handleCreateGroup()}
            disabled={busyId === 'create-group' || !groupName.trim()}
            leftIcon={<Users className="h-3.5 w-3.5" />}
          >
            Create group
          </Button>
          <div>
            <label className="text-[10px] font-semibold uppercase text-slate-400">Group id (add members)</label>
            <input
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              className="mt-1 block w-56 rounded-md border border-slate-200 px-2 py-1.5 text-[12.5px]"
              placeholder="Kissflow group id"
            />
          </div>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-900">{error}</div>
      ) : null}
      {message ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12.5px] text-emerald-900">
          {message}
        </div>
      ) : null}
      {payload?.warning ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
          {payload.warning}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
        <table className="min-w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="px-3 py-2.5 text-left font-bold">User</th>
              <th className="px-3 py-2.5 text-left font-bold">Email</th>
              <th className="px-3 py-2.5 text-center font-bold">Score</th>
              <th className="px-3 py-2.5 text-center font-bold">Items</th>
              <th className="px-3 py-2.5 text-left font-bold">Last sign-in</th>
              <th className="px-3 py-2.5 text-left font-bold">Suggestion</th>
              <th className="px-3 py-2.5 text-left font-bold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && !payload ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                  <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
                  Ranking cleanup candidates…
                </td>
              </tr>
            ) : !payload?.suggestions.length ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                  No cleanup candidates with the current rules.
                </td>
              </tr>
            ) : (
              payload.suggestions.map((row, index) => (
                <tr key={row.email} className={index % 2 ? 'bg-[#fff7f7]' : 'bg-white'}>
                  <td className="px-3 py-2 font-medium text-slate-800">{row.user}</td>
                  <td className="px-3 py-2 text-slate-700">{row.email}</td>
                  <td className="px-3 py-2 text-center tabular-nums font-semibold">{row.score}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{row.item_count}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {row.last_sign_in ? new Date(row.last_sign_in).toLocaleDateString('en-IN') : 'Never'}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{row.rationale}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200 disabled:opacity-50"
                        disabled={busyId === row.email || !row.user_id}
                        onClick={() => void confirmDeactivate(row)}
                      >
                        <UserMinus className="h-3 w-3" />
                        Deactivate
                      </button>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-md bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50"
                        disabled={busyId === `add-${row.email}` || !row.user_id || !groupId.trim()}
                        onClick={() => void handleAddSelected(row)}
                      >
                        Add to group
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
