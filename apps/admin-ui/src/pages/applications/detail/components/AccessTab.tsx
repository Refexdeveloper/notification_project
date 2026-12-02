import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Eye, EyeOff, Lock, RefreshCw, Search, Shield } from 'lucide-react';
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
import {
  ACCESS_SECTION_IDS,
  loadAccessSectionPrefs,
  rowMatchesFilter,
  saveAccessSectionPrefs,
  type AccessSectionId,
  type AccessSectionPrefs,
} from '@/lib/accessSectionPrefs';
import AccessCleanupPanel from './AccessCleanupPanel';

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
    <h3 className="rounded-md bg-[#1e3a5f] px-3.5 py-2.5 text-[12px] font-bold uppercase tracking-[0.35px] text-white">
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

function AccessSection({
  id,
  title,
  visible,
  filter,
  onToggle,
  onFilter,
  children,
}: {
  id: AccessSectionId;
  title: string;
  visible: boolean;
  filter: string;
  onToggle: (id: AccessSectionId) => void;
  onFilter: (id: AccessSectionId, value: string) => void;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onToggle(id)}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
          aria-expanded={visible}
        >
          {visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          {visible ? 'Hide' : 'Show'}
        </button>
        <div className="min-w-0 flex-1">
          <SectionTitle>{title}</SectionTitle>
        </div>
        {visible ? (
          <label className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={filter}
              onChange={(e) => onFilter(id, e.target.value)}
              placeholder="Filter headings…"
              className="w-44 rounded-md border border-slate-200 bg-white py-1.5 pl-7 pr-2 text-[12px] text-slate-700 outline-none focus:border-[#0f6cbd]"
            />
          </label>
        ) : null}
      </div>
      {visible ? children : (
        <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-[12px] text-slate-500">
          Section hidden. Click Show to restore.
        </p>
      )}
    </section>
  );
}

const SECTION_LABELS: Record<AccessSectionId, string> = {
  cleanup: 'Cleanup suggestions (500-seat)',
  users: 'A. Activated user inventory',
  segregation: 'Application-wise segregation',
  roles: 'Application-wise role inventory',
  groups: 'B. Existing group inventory',
  recommendations: 'C. Recommended application-role groups',
  missing: 'Users missing from expected groups',
  mappings: 'Recommended user-to-group mapping',
  schema: 'Proposed Kissflow schema structure',
  unresolved: 'Unresolved discrepancies',
};

export default function AccessTab({ app, systemApps }: AccessTabProps) {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<AccessInventoryResult | null>(null);
  const inventoryApps = systemApps?.length ? systemApps : app ? [app] : [];
  const scopeKey = systemApps?.length
    ? 'workspace'
    : String(app?.appId || app?.id || 'app');
  const scopeLabel = systemApps?.length
    ? `${systemApps.length} system application${systemApps.length === 1 ? '' : 's'}`
    : app?.displayName || app?.name || 'Application';
  const environment =
    ((systemApps?.[0]?.environment || app?.environment || 'Production') === 'Development'
      ? 'development'
      : 'production');

  const [sectionVisible, setSectionVisible] = useState<AccessSectionPrefs>(() =>
    loadAccessSectionPrefs(scopeKey),
  );
  const [sectionFilters, setSectionFilters] = useState<Partial<Record<AccessSectionId, string>>>({});
  const [panelOpen, setPanelOpen] = useState(true);

  useEffect(() => {
    setSectionVisible(loadAccessSectionPrefs(scopeKey));
  }, [scopeKey]);

  const toggleSection = useCallback(
    (id: AccessSectionId) => {
      setSectionVisible((prev) => {
        const next = { ...prev, [id]: !prev[id] };
        saveAccessSectionPrefs(scopeKey, next);
        return next;
      });
    },
    [scopeKey],
  );

  const setFilter = useCallback((id: AccessSectionId, value: string) => {
    setSectionFilters((prev) => ({ ...prev, [id]: value }));
  }, []);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    if (accessInventoryUsesServer()) {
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
  }, [app, environment, systemApps]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = result?.summary;

  const filteredUsers = useMemo(() => {
    const q = sectionFilters.users || '';
    return (result?.users || []).filter((row) => rowMatchesFilter(row as unknown as Record<string, unknown>, q));
  }, [result?.users, sectionFilters.users]);

  const filteredSegregation = useMemo(() => {
    const q = sectionFilters.segregation || '';
    return (result?.segregation || []).filter((row) =>
      rowMatchesFilter(row as unknown as Record<string, unknown>, q),
    );
  }, [result?.segregation, sectionFilters.segregation]);

  const filteredRoles = useMemo(() => {
    const q = sectionFilters.roles || '';
    return (result?.roleInventory || []).filter((row) =>
      rowMatchesFilter(row as unknown as Record<string, unknown>, q),
    );
  }, [result?.roleInventory, sectionFilters.roles]);

  const filteredGroups = useMemo(() => {
    const q = sectionFilters.groups || '';
    return (result?.groups || []).filter((row) =>
      rowMatchesFilter(row as unknown as Record<string, unknown>, q),
    );
  }, [result?.groups, sectionFilters.groups]);

  const filteredRecommendations = useMemo(() => {
    const q = sectionFilters.recommendations || '';
    return (result?.recommendations || []).filter((row) =>
      rowMatchesFilter(row as unknown as Record<string, unknown>, q),
    );
  }, [result?.recommendations, sectionFilters.recommendations]);

  const filteredMissing = useMemo(() => {
    const q = sectionFilters.missing || '';
    return (result?.missingMemberships || []).filter((row) =>
      rowMatchesFilter(row as unknown as Record<string, unknown>, q),
    );
  }, [result?.missingMemberships, sectionFilters.missing]);

  const filteredMappings = useMemo(() => {
    const q = sectionFilters.mappings || '';
    return (result?.mappings || []).filter((row) =>
      rowMatchesFilter(row as unknown as Record<string, unknown>, q),
    );
  }, [result?.mappings, sectionFilters.mappings]);

  const filteredSchema = useMemo(() => {
    const q = sectionFilters.schema || '';
    return (result?.proposedSchema || []).filter((row) =>
      rowMatchesFilter(row as unknown as Record<string, unknown>, q),
    );
  }, [result?.proposedSchema, sectionFilters.schema]);

  const filteredUnresolved = useMemo(() => {
    const q = String(sectionFilters.unresolved || '').trim().toLowerCase();
    return (result?.unresolved || []).filter((item) => !q || item.toLowerCase().includes(q));
  }, [result?.unresolved, sectionFilters.unresolved]);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[#d7e2ef] bg-[#f5f8fc] px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f3fc] px-2.5 py-1 text-[11px] font-semibold text-[#0f6cbd] ring-1 ring-[#c5ddf3]">
              <Shield className="h-3.5 w-3.5" />
              Access · Stage 2 mutations behind confirm
            </div>
            <h2 className="mt-2 text-base font-semibold text-slate-900">Access inventory</h2>
            <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-slate-600">
              Uses the user list already stored for each connected application, then saves
              the result in PostgreSQL{' '}
              <span className="font-semibold text-slate-800">kissflow_access_inventory</span>.
              Scope: <span className="font-semibold text-slate-800">{scopeLabel}</span>.
              Hide any section and filter table headings. Cleanup suggestions can deactivate or
              change groups after explicit confirmation.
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
            Mutations require confirm
          </span>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200"
            onClick={() => setPanelOpen((v) => !v)}
          >
            {panelOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            Section visibility
          </button>
        </div>

        {panelOpen ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {ACCESS_SECTION_IDS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => toggleSection(id)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${
                  sectionVisible[id]
                    ? 'bg-[#0f6cbd] text-white ring-[#0f6cbd]'
                    : 'bg-white text-slate-500 ring-slate-200'
                }`}
              >
                {SECTION_LABELS[id]}
              </button>
            ))}
          </div>
        ) : null}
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
          <code className="text-[12px]">kissflow_access_inventory</code>.
        </div>
      ) : null}

      <AccessSection
        id="cleanup"
        title={SECTION_LABELS.cleanup}
        visible={sectionVisible.cleanup}
        filter={sectionFilters.cleanup || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
        <AccessCleanupPanel
          environment={environment}
          applicationId={systemApps?.length ? undefined : app?.appId || app?.id}
          applicationName={systemApps?.length ? undefined : app?.displayName || app?.name}
        />
      </AccessSection>

      <AccessSection
        id="users"
        title={SECTION_LABELS.users}
        visible={sectionVisible.users}
        filter={sectionFilters.users || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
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
              ) : !filteredUsers.length ? (
                <tr>
                  <EmptyCell>No activated user rows match this filter.</EmptyCell>
                </tr>
              ) : (
                filteredUsers.slice(0, 300).map((row, index) => (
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
      </AccessSection>

      <AccessSection
        id="segregation"
        title={SECTION_LABELS.segregation}
        visible={sectionVisible.segregation}
        filter={sectionFilters.segregation || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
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
              {filteredSegregation.map((row, index) => (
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
      </AccessSection>

      <AccessSection
        id="roles"
        title={SECTION_LABELS.roles}
        visible={sectionVisible.roles}
        filter={sectionFilters.roles || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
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
              {!filteredRoles.length ? (
                <tr>
                  <EmptyCell cols={4}>No AppRoles match this filter.</EmptyCell>
                </tr>
              ) : (
                filteredRoles.map((row, index) => (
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
      </AccessSection>

      <AccessSection
        id="groups"
        title={SECTION_LABELS.groups}
        visible={sectionVisible.groups}
        filter={sectionFilters.groups || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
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
              {!filteredGroups.length ? (
                <tr>
                  <EmptyCell cols={6}>No groups match this filter.</EmptyCell>
                </tr>
              ) : (
                filteredGroups.map((row, index) => (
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
      </AccessSection>

      <AccessSection
        id="recommendations"
        title={SECTION_LABELS.recommendations}
        visible={sectionVisible.recommendations}
        filter={sectionFilters.recommendations || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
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
              {filteredRecommendations.map((row, index) => (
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
      </AccessSection>

      <AccessSection
        id="missing"
        title={SECTION_LABELS.missing}
        visible={sectionVisible.missing}
        filter={sectionFilters.missing || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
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
              {!filteredMissing.length ? (
                <tr>
                  <EmptyCell cols={7}>No missing memberships match this filter.</EmptyCell>
                </tr>
              ) : (
                filteredMissing.slice(0, 300).map((row, index) => (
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
      </AccessSection>

      <AccessSection
        id="mappings"
        title={SECTION_LABELS.mappings}
        visible={sectionVisible.mappings}
        filter={sectionFilters.mappings || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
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
              {!filteredMappings.length ? (
                <tr>
                  <EmptyCell cols={7}>No mappings match this filter.</EmptyCell>
                </tr>
              ) : (
                filteredMappings.slice(0, 300).map((row, index) => (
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
      </AccessSection>

      <AccessSection
        id="schema"
        title={SECTION_LABELS.schema}
        visible={sectionVisible.schema}
        filter={sectionFilters.schema || ''}
        onToggle={toggleSection}
        onFilter={setFilter}
      >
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
              {filteredSchema.map((row, index) => (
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
      </AccessSection>

      {result?.unresolved?.length ? (
        <AccessSection
          id="unresolved"
          title={SECTION_LABELS.unresolved}
          visible={sectionVisible.unresolved}
          filter={sectionFilters.unresolved || ''}
          onToggle={toggleSection}
          onFilter={setFilter}
        >
          <ul className="ml-4 list-disc space-y-1.5 rounded-lg border border-[#e5e7eb] bg-white px-4 py-3 text-[12.5px] text-slate-700">
            {filteredUnresolved.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </AccessSection>
      ) : null}

      {result?.generatedAt ? (
        <p className="text-[11px] text-slate-400">
          Generated {new Date(result.generatedAt).toLocaleString('en-IN')} · stored in
          kissflow_access_inventory · cleanup mutations are confirm-gated
        </p>
      ) : null}
    </div>
  );
}
