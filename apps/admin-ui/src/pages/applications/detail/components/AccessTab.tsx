import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Lock, RefreshCw, Shield } from 'lucide-react';
import type { KissflowApplication } from '@/mocks/applications';
import { Button } from '@/components/ui/Button';
import {
  loadAccessInventory,
  loadAccessInventoryForSystemApps,
  type AccessInventoryResult,
} from '@/services/accessInventory';
import {
  accessInventoryUsesServer,
  fetchStoredAccessInventory,
} from '@/services/accessInventoryApi';

interface AccessTabProps {
  /** Single app (application detail tab). */
  app?: KissflowApplication;
  /**
   * All applications already registered in Notification Engine.
   * When provided (Access workspace), inventory runs across every system app automatically.
   */
  systemApps?: KissflowApplication[];
}

function SectionTitle({ children }: { children: string }) {
  return (
    <h3 className="mb-2 rounded-md bg-[#1e3a5f] px-3.5 py-2.5 text-[12px] font-bold uppercase tracking-[0.35px] text-white">
      {children}
    </h3>
  );
}

function EmptyCell({ children, cols = 8 }: { children: string; cols?: number }) {
  return (
    <td colSpan={cols} className="px-3 py-8 text-center text-[12.5px] text-[#888]">
      {children}
    </td>
  );
}

function SummaryCard({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-xl border border-[#d7e2ef] bg-white px-3 py-2.5">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</div>
    </div>
  );
}

export default function AccessTab({ app, systemApps }: AccessTabProps) {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<AccessInventoryResult | null>(null);
  const inventoryApps = systemApps?.length ? systemApps : app ? [app] : [];
  const scopeLabel = systemApps?.length
    ? `${systemApps.length} system application${systemApps.length === 1 ? '' : 's'}`
    : app?.displayName || app?.name || 'Application';

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    if (accessInventoryUsesServer()) {
      const environment =
        (systemApps?.[0]?.environment || app?.environment || 'Production') === 'Development'
          ? 'development'
          : 'production';
      const applicationId = systemApps?.length ? '' : app?.appId || app?.id || '';
      const applicationName = systemApps?.length ? '' : app?.displayName || app?.name || '';
      const stored = await fetchStoredAccessInventory({
        environment,
        applicationId,
        applicationName,
        refresh,
      });
      if (stored) {
        setResult(stored);
        setLoading(false);
        return;
      }
    }
    const next = systemApps?.length
      ? await loadAccessInventoryForSystemApps(systemApps)
      : app
        ? await loadAccessInventory(app)
        : await loadAccessInventoryForSystemApps([]);
    setResult(next);
    setLoading(false);
  }, [app, systemApps]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = result?.summary;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[#d7e2ef] bg-[#f5f8fc] px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f3fc] px-2.5 py-1 text-[11px] font-semibold text-[#0f6cbd] ring-1 ring-[#c5ddf3]">
              <Shield className="h-3.5 w-3.5" />
              Analysis only · Stage 1
            </div>
            <h2 className="mt-2 text-base font-semibold text-slate-900">Access inventory</h2>
            <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-slate-600">
              Uses the user list already stored for each connected application, then saves
              the result in PostgreSQL{' '}
              <span className="font-semibold text-slate-800">kissflow_access_inventory</span>.
              Scope: <span className="font-semibold text-slate-800">{scopeLabel}</span>. Refresh
              reloads those users and Kissflow groups read-only. Account roles, application roles,
              and groups stay separate. No activation, deactivation, group creation, or membership
              changes.
            </p>
            {inventoryApps.length > 1 ? (
              <p className="mt-2 text-[12px] text-slate-500">
                Scope: {inventoryApps.map((a) => a.displayName || a.name).join(' · ')}
              </p>
            ) : null}
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void load(true)}
            disabled={loading || inventoryApps.length === 0}
            leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
          >
            {loading
              ? 'Loading…'
              : systemApps?.length
                ? 'Refresh all system apps'
                : 'Refresh inventory'}
          </Button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-slate-500 ring-1 ring-slate-200">
            <Lock className="h-3 w-3" />
            Activate / Deactivate disabled
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-slate-500 ring-1 ring-slate-200">
            <Lock className="h-3 w-3" />
            Create group / Add members disabled
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-slate-500 ring-1 ring-slate-200">
            <Lock className="h-3 w-3" />
            Assign access disabled
          </span>
        </div>
      </div>

      {summary ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard label="Activated users" value={summary.activatedUsers} />
          <SummaryCard label="User × role rows" value={summary.userRoleRows} />
          <SummaryCard label="App roles" value={summary.rolesObserved} />
          <SummaryCard label="Groups" value={summary.groupsObserved} />
          <SummaryCard label="Missing memberships" value={summary.missingMemberships} />
          <SummaryCard label="New groups proposed" value={summary.recommendedNewGroups} />
        </div>
      ) : null}

      {result?.warning ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12.5px] text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{result.warning}</span>
        </div>
      ) : null}

      {result?.errors?.length ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12.5px] text-rose-900">
          {result.errors.map((err) => (
            <p key={err}>{err}</p>
          ))}
        </div>
      ) : null}

      {result?.pendingDataAccess ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-[13px] text-slate-600">
          Inventory pending a stored snapshot. Credentials already live in PostgreSQL. Use{' '}
          <strong>Refresh inventory</strong> to pull Kissflow read-only into{' '}
          <code className="text-[12px]">kissflow_access_inventory</code>. Naming examples stay
          placeholders until AppRoles are verified for each application.
        </div>
      ) : null}

      <section>
        <SectionTitle>A. Activated user inventory</SectionTitle>
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="px-3 py-2.5 text-left font-bold">User</th>
                <th className="px-3 py-2.5 text-left font-bold">Email</th>
                <th className="px-3 py-2.5 text-left font-bold">Application</th>
                <th className="px-3 py-2.5 text-left font-bold">Application role</th>
                <th className="px-3 py-2.5 text-left font-bold">Status</th>
                <th className="px-3 py-2.5 text-left font-bold">Account role (separate)</th>
              </tr>
            </thead>
            <tbody>
              {loading && !result ? (
                <tr>
                  <EmptyCell>Loading inventory…</EmptyCell>
                </tr>
              ) : !result?.users.length ? (
                <tr>
                  <EmptyCell>No activated user rows yet — pending verified AppRoles / membership.</EmptyCell>
                </tr>
              ) : (
                result.users.slice(0, 300).map((row, index) => (
                  <tr
                    key={`${row.email}-${row.applicationRole}-${index}`}
                    className={index % 2 ? 'bg-[#f8fafc]' : 'bg-white'}
                  >
                    <td className="px-3 py-2 font-medium text-slate-800">{row.user || '—'}</td>
                    <td className="px-3 py-2 text-slate-700">{row.email || '—'}</td>
                    <td className="px-3 py-2 text-slate-700">{row.application}</td>
                    <td className="px-3 py-2 text-slate-700">{row.applicationRole}</td>
                    <td className="px-3 py-2 text-slate-700">{row.status}</td>
                    <td className="px-3 py-2 text-slate-500">{row.accountRole || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <SectionTitle>Application-wise segregation</SectionTitle>
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="px-3 py-2.5 text-left font-bold">Application</th>
                <th className="px-3 py-2.5 text-center font-bold">Users with verified AppRole</th>
                <th className="px-3 py-2.5 text-center font-bold">Users without verified AppRole</th>
                <th className="px-3 py-2.5 text-center font-bold">Distinct AppRoles</th>
                <th className="px-3 py-2.5 text-center font-bold">Distinct groups</th>
                <th className="px-3 py-2.5 text-left font-bold">Note</th>
              </tr>
            </thead>
            <tbody>
              {(result?.segregation || []).map((row, index) => (
                <tr key={row.application} className={index % 2 ? 'bg-[#f8fafc]' : 'bg-white'}>
                  <td className="px-3 py-2 font-medium text-slate-800">{row.application}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{row.usersWithVerifiedRole}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{row.usersWithoutVerifiedRole}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{row.distinctAppRoles}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{row.distinctGroups}</td>
                  <td className="px-3 py-2 text-slate-500">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <SectionTitle>Application-wise role inventory</SectionTitle>
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="px-3 py-2.5 text-left font-bold">Application</th>
                <th className="px-3 py-2.5 text-left font-bold">Application role</th>
                <th className="px-3 py-2.5 text-center font-bold">Users</th>
                <th className="px-3 py-2.5 text-left font-bold">User sample</th>
              </tr>
            </thead>
            <tbody>
              {!result?.roleInventory.length ? (
                <tr>
                  <EmptyCell cols={4}>No AppRoles discovered yet for this application context.</EmptyCell>
                </tr>
              ) : (
                result.roleInventory.map((row, index) => (
                  <tr
                    key={`${row.applicationRole}-${index}`}
                    className={index % 2 ? 'bg-[#f8fafc]' : 'bg-white'}
                  >
                    <td className="px-3 py-2 text-slate-800">{row.application}</td>
                    <td className="px-3 py-2 font-medium text-slate-800">{row.applicationRole}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{row.userCount}</td>
                    <td className="px-3 py-2 text-slate-600">{row.userSample || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <SectionTitle>B. Existing group inventory</SectionTitle>
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="px-3 py-2.5 text-left font-bold">Application</th>
                <th className="px-3 py-2.5 text-left font-bold">Existing group</th>
                <th className="px-3 py-2.5 text-center font-bold">Current members</th>
                <th className="px-3 py-2.5 text-left font-bold">Member sample</th>
                <th className="px-3 py-2.5 text-left font-bold">Status</th>
                <th className="px-3 py-2.5 text-left font-bold">Source</th>
              </tr>
            </thead>
            <tbody>
              {!result?.groups.length ? (
                <tr>
                  <EmptyCell cols={6}>
                    No groups observed yet — to verify via group APIs or export.
                  </EmptyCell>
                </tr>
              ) : (
                result.groups.map((row, index) => (
                  <tr
                    key={`${row.existingGroup}-${index}`}
                    className={index % 2 ? 'bg-[#f8fafc]' : 'bg-white'}
                  >
                    <td className="px-3 py-2 text-slate-800">{row.application}</td>
                    <td className="px-3 py-2 font-medium text-slate-800">{row.existingGroup}</td>
                    <td className="px-3 py-2 text-center tabular-nums text-slate-700">
                      {row.currentMembers}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.memberSample || '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{row.status}</td>
                    <td className="px-3 py-2 text-slate-500">{row.source}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <SectionTitle>C. Recommended application-role groups</SectionTitle>
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="px-3 py-2.5 text-left font-bold">Application</th>
                <th className="px-3 py-2.5 text-left font-bold">Role</th>
                <th className="px-3 py-2.5 text-left font-bold">Recommended group</th>
                <th className="px-3 py-2.5 text-center font-bold">Users to map</th>
                <th className="px-3 py-2.5 text-left font-bold">Users sample</th>
                <th className="px-3 py-2.5 text-left font-bold">Note</th>
              </tr>
            </thead>
            <tbody>
              {(result?.recommendations || []).map((row, index) => (
                <tr
                  key={`${row.recommendedGroup}-${index}`}
                  className={index % 2 ? 'bg-[#f8fafc]' : 'bg-white'}
                >
                  <td className="px-3 py-2 text-slate-800">{row.application}</td>
                  <td className="px-3 py-2 text-slate-700">{row.role}</td>
                  <td className="px-3 py-2 font-semibold text-[#0f766e]">{row.recommendedGroup}</td>
                  <td className="px-3 py-2 text-center tabular-nums text-slate-700">
                    {row.usersToMap}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{row.userSample || '—'}</td>
                  <td className="px-3 py-2 text-slate-500">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <SectionTitle>Users missing from expected groups</SectionTitle>
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="px-3 py-2.5 text-left font-bold">User</th>
                <th className="px-3 py-2.5 text-left font-bold">Email</th>
                <th className="px-3 py-2.5 text-left font-bold">Application</th>
                <th className="px-3 py-2.5 text-left font-bold">Application role</th>
                <th className="px-3 py-2.5 text-left font-bold">Expected group</th>
                <th className="px-3 py-2.5 text-left font-bold">Current groups</th>
                <th className="px-3 py-2.5 text-left font-bold">Gap</th>
              </tr>
            </thead>
            <tbody>
              {!result?.missingMemberships.length ? (
                <tr>
                  <EmptyCell cols={7}>
                    No missing memberships detected for verified AppRoles (or roles not available yet).
                  </EmptyCell>
                </tr>
              ) : (
                result.missingMemberships.slice(0, 300).map((row, index) => (
                  <tr
                    key={`${row.email}-${row.expectedGroup}-${index}`}
                    className={index % 2 ? 'bg-[#fff7f7]' : 'bg-white'}
                  >
                    <td className="px-3 py-2 font-medium text-slate-800">{row.user}</td>
                    <td className="px-3 py-2 text-slate-700">{row.email || '—'}</td>
                    <td className="px-3 py-2 text-slate-700">{row.application}</td>
                    <td className="px-3 py-2 text-slate-700">{row.applicationRole}</td>
                    <td className="px-3 py-2 font-semibold text-[#b91c1c]">{row.expectedGroup}</td>
                    <td className="px-3 py-2 text-slate-500">{row.currentGroups}</td>
                    <td className="px-3 py-2 text-slate-600">{row.gap}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <SectionTitle>Recommended user-to-group mapping</SectionTitle>
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="px-3 py-2.5 text-left font-bold">User</th>
                <th className="px-3 py-2.5 text-left font-bold">Email</th>
                <th className="px-3 py-2.5 text-left font-bold">Application</th>
                <th className="px-3 py-2.5 text-left font-bold">Application role</th>
                <th className="px-3 py-2.5 text-left font-bold">Recommended group</th>
                <th className="px-3 py-2.5 text-center font-bold">Already in group</th>
                <th className="px-3 py-2.5 text-left font-bold">Action if approved</th>
              </tr>
            </thead>
            <tbody>
              {!result?.mappings.length ? (
                <tr>
                  <EmptyCell cols={7}>No mappings yet — requires verified AppRoles.</EmptyCell>
                </tr>
              ) : (
                result.mappings.slice(0, 300).map((row, index) => (
                  <tr
                    key={`${row.email}-${row.recommendedGroup}-${index}`}
                    className={index % 2 ? 'bg-[#f8fafc]' : 'bg-white'}
                  >
                    <td className="px-3 py-2 font-medium text-slate-800">{row.user}</td>
                    <td className="px-3 py-2 text-slate-700">{row.email || '—'}</td>
                    <td className="px-3 py-2 text-slate-700">{row.application}</td>
                    <td className="px-3 py-2 text-slate-700">{row.applicationRole}</td>
                    <td className="px-3 py-2 font-semibold text-[#0f766e]">{row.recommendedGroup}</td>
                    <td className="px-3 py-2 text-center text-slate-700">
                      {row.alreadyInGroup ? 'Yes' : 'No'}
                    </td>
                    <td className="px-3 py-2 text-slate-500">{row.actionIfApproved}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          Mapping is a recommendation only. No Kissflow membership changes are performed in stage 1.
        </p>
      </section>

      <section>
        <SectionTitle>Proposed Kissflow schema structure</SectionTitle>
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb]">
          <table className="min-w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="px-3 py-2.5 text-left font-bold">Application</th>
                <th className="px-3 py-2.5 text-left font-bold">Application role</th>
                <th className="px-3 py-2.5 text-left font-bold">Proposed group</th>
                <th className="px-3 py-2.5 text-left font-bold">Purpose</th>
                <th className="px-3 py-2.5 text-left font-bold">Status</th>
              </tr>
            </thead>
            <tbody>
              {(result?.proposedSchema || []).map((row, index) => (
                <tr
                  key={`${row.proposedGroup}-${index}`}
                  className={index % 2 ? 'bg-[#f8fafc]' : 'bg-white'}
                >
                  <td className="px-3 py-2 text-slate-800">{row.application}</td>
                  <td className="px-3 py-2 text-slate-700">{row.applicationRole}</td>
                  <td className="px-3 py-2 font-semibold text-[#0f766e]">{row.proposedGroup}</td>
                  <td className="px-3 py-2 text-slate-600">{row.purpose}</td>
                  <td className="px-3 py-2 text-slate-500">{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          STOP for approval. Schema / NE configuration writes are stage 2 only.
        </p>
      </section>

      {result?.unresolved?.length ? (
        <section>
          <SectionTitle>Unresolved discrepancies</SectionTitle>
          <ul className="ml-4 list-disc space-y-1.5 rounded-lg border border-[#e5e7eb] bg-white px-4 py-3 text-[12.5px] text-slate-700">
            {result.unresolved.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {result?.generatedAt ? (
        <p className="text-[11px] text-slate-400">
          Generated {new Date(result.generatedAt).toLocaleString('en-IN')} · stored in
          kissflow_access_inventory · read-only · mutations locked
        </p>
      ) : null}
    </div>
  );
}
