/**
 * Read-only Kissflow access inventory (stage 1).
 * Never mutates users, groups, or permissions.
 */
import type { KissflowApplication } from '@/mocks/applications';
import { REFEX_ENV_CONFIG } from '@/seeds/refexAppCatalog';
import {
  enrichUsersWithGroups,
  extractUserGroupNames,
  fetchAllKissflowUsers,
  parseKissflowListPayload,
  type KissflowUserRecord,
} from '@/services/kissflowUsers';
import { kissflowFetch, pickString } from '@/services/kissflowClient';
import { withRuntimeKissflowCreds } from '@/services/kissflowRuntimeCreds';

export type AccessUserRow = {
  user: string;
  userId?: string;
  email: string;
  application: string;
  applicationRole: string;
  status: string;
  accountRole: string;
};

export type AccessGroupRow = {
  application: string;
  existingGroup: string;
  currentMembers: number;
  memberSample: string;
  status: string;
  source: 'user_records' | 'group_api' | 'merged';
};

export type AccessRecommendationRow = {
  application: string;
  role: string;
  recommendedGroup: string;
  usersToMap: number;
  userSample: string;
  note: string;
  isNewGroup: boolean;
};

export type AccessSegregationRow = {
  application: string;
  usersWithVerifiedRole: number;
  usersWithoutVerifiedRole: number;
  distinctAppRoles: number;
  distinctGroups: number;
  note: string;
};

export type AccessRoleInventoryRow = {
  application: string;
  applicationRole: string;
  userCount: number;
  userSample: string;
};

export type AccessMissingMembershipRow = {
  user: string;
  email: string;
  application: string;
  applicationRole: string;
  expectedGroup: string;
  currentGroups: string;
  gap: string;
};

export type AccessMappingRow = {
  user: string;
  email: string;
  application: string;
  applicationRole: string;
  recommendedGroup: string;
  alreadyInGroup: boolean;
  actionIfApproved: string;
};

export type AccessSchemaRow = {
  application: string;
  applicationRole: string;
  proposedGroup: string;
  purpose: string;
  status: 'reuse_existing' | 'create_after_approval' | 'example_only';
};

export type AccessInventoryResult = {
  ok: boolean;
  pendingDataAccess: boolean;
  generatedAt: string;
  applicationLabel: string;
  summary: {
    activatedUsers: number;
    userRoleRows: number;
    groupsObserved: number;
    rolesObserved: number;
    missingMemberships: number;
    recommendedNewGroups: number;
  };
  users: AccessUserRow[];
  segregation: AccessSegregationRow[];
  roleInventory: AccessRoleInventoryRow[];
  groups: AccessGroupRow[];
  recommendations: AccessRecommendationRow[];
  missingMemberships: AccessMissingMembershipRow[];
  mappings: AccessMappingRow[];
  proposedSchema: AccessSchemaRow[];
  unresolved: string[];
  errors: string[];
  warning?: string;
};

const EXAMPLE_RECS: AccessRecommendationRow[] = [
  {
    application: 'Project Management',
    role: 'Admin',
    recommendedGroup: 'PM_Admin',
    usersToMap: 0,
    userSample: 'Naming example only',
    note: 'Example — not a confirmed live group',
    isNewGroup: true,
  },
  {
    application: 'Project Management',
    role: 'Employee',
    recommendedGroup: 'PM_Employee',
    usersToMap: 0,
    userSample: 'Naming example only',
    note: 'Example — not a confirmed live group',
    isNewGroup: true,
  },
  {
    application: 'Finance',
    role: 'Admin',
    recommendedGroup: 'Finance_Admin',
    usersToMap: 0,
    userSample: 'Naming example only',
    note: 'Example — not a confirmed live group',
    isNewGroup: true,
  },
  {
    application: 'Finance',
    role: 'Approver',
    recommendedGroup: 'Finance_Approver',
    usersToMap: 0,
    userSample: 'Naming example only',
    note: 'Example — not a confirmed live group',
    isNewGroup: true,
  },
];

function emptySummary() {
  return {
    activatedUsers: 0,
    userRoleRows: 0,
    groupsObserved: 0,
    rolesObserved: 0,
    missingMemberships: 0,
    recommendedNewGroups: 0,
  };
}

function withKissflowCredentials(app: KissflowApplication): KissflowApplication {
  // Session paste (Access page) → app fields → Vite env (REFEX_ENV_CONFIG).
  const withRuntime = withRuntimeKissflowCreds(app);
  const creds = REFEX_ENV_CONFIG[withRuntime.environment];
  return {
    ...withRuntime,
    accountId: withRuntime.accountId || creds?.accountId || withRuntime.accountId,
    subdomain: withRuntime.subdomain || creds?.subdomain || withRuntime.subdomain,
    accessKeyId: withRuntime.accessKeyId || creds?.accessKeyId || withRuntime.accessKeyId,
    accessKeySecret:
      withRuntime.accessKeySecret || creds?.accessKeySecret || withRuntime.accessKeySecret,
  };
}

function hasCredentials(app: KissflowApplication): boolean {
  const resolved = withKissflowCredentials(app);
  return Boolean(resolved.accountId && resolved.accessKeyId && resolved.accessKeySecret);
}

function extractAppRoles(raw: Record<string, unknown>): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const push = (val: unknown) => {
    if (!val) return;
    if (Array.isArray(val)) {
      val.forEach(push);
      return;
    }
    if (typeof val === 'object') {
      const o = val as Record<string, unknown>;
      const name = pickString(o, ['Name', 'name', 'Title', 'DisplayName', 'RoleName']);
      const id = pickString(o, ['_id', 'Id', 'id']) || name;
      if (name) out.push({ id, name });
    } else if (typeof val === 'string' && val.trim()) {
      out.push({ id: val.trim(), name: val.trim() });
    }
  };

  // Do not read generic `Roles` / UserType here — account roles stay separate.
  for (const key of ['AppRoles', 'app_roles', 'ApplicationRoles']) {
    if (key in raw) push(raw[key]);
  }

  const seen = new Set<string>();
  return out.filter((r) => {
    const k = r.name.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function slugGroupName(appLabel: string, role: string): string {
  const appPart = appLabel
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .split('_')
    .filter(Boolean)
    .map((p) => p.slice(0, 1).toUpperCase() + p.slice(1).toLowerCase())
    .join('');
  const rolePart = role.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const compactApp =
    appPart
      .replace(/Management/gi, '')
      .replace(/Tracker/gi, '')
      .replace(/Service/gi, '')
      .slice(0, 24) || 'App';
  return `${compactApp}_${rolePart}`.replace(/__+/g, '_');
}

function groupNameMatch(existing: string, recommended: string): boolean {
  const a = existing.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const b = recommended.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return a === b || a.includes(b) || b.includes(a);
}

async function enrichWithAppRoles(
  app: KissflowApplication,
  users: KissflowUserRecord[],
  concurrency = 6,
  maxDetail = 150,
): Promise<KissflowUserRecord[]> {
  const target = users.slice(0, maxDetail);
  const out = [...users];
  let cursor = 0;

  async function worker() {
    while (cursor < target.length) {
      const i = cursor++;
      const u = target[i];
      const roles = extractAppRoles(u.raw);
      if (roles.length) continue;
      const path = `/user/2/${encodeURIComponent(app.accountId)}/${encodeURIComponent(u.userId)}`;
      const res = await kissflowFetch(app, path);
      if (!res.ok || !res.data || typeof res.data !== 'object') continue;
      const detail = res.data as Record<string, unknown>;
      const groups = extractUserGroupNames(detail);
      out[i] = {
        ...out[i],
        groups: groups.length ? groups : out[i].groups,
        raw: { ...out[i].raw, ...detail },
      };
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, target.length)) }, () => worker()),
  );
  return out;
}

/** Read-only group directory pull (no membership mutation). */
async function fetchKissflowGroupDirectory(
  app: KissflowApplication,
): Promise<{ names: string[]; errors: string[] }> {
  const errors: string[] = [];
  const names = new Set<string>();
  const account = encodeURIComponent(app.accountId);
  const candidates = [
    `/group/2/${account}/list?page_number=1&page_size=1000`,
    `/group/2/${account}/?page_number=1&page_size=1000`,
    `/group/2/${account}?page_number=1&page_size=1000`,
  ];

  for (const path of candidates) {
    const res = await kissflowFetch(app, path);
    if (!res.ok) {
      errors.push(`Group list ${path}: ${res.error || `HTTP ${res.status}`}`);
      continue;
    }
    const parsed = parseKissflowListPayload(res.data);
    for (const item of parsed.items) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const name = pickString(o, ['Name', 'name', 'DisplayName', 'Title', 'GroupName']);
      if (name) names.add(name);
    }
    if (names.size) break;
  }

  return { names: [...names].sort((a, b) => a.localeCompare(b)), errors };
}

function buildEmptyPending(app: KissflowApplication, errors: string[]): AccessInventoryResult {
  const applicationLabel = app.displayName || app.name;
  return {
    ok: false,
    pendingDataAccess: true,
    generatedAt: new Date().toISOString(),
    applicationLabel,
    summary: emptySummary(),
    users: [],
    segregation: [
      {
        application: applicationLabel,
        usersWithVerifiedRole: 0,
        usersWithoutVerifiedRole: 0,
        distinctAppRoles: 0,
        distinctGroups: 0,
        note: 'Pending data access — do not assume activated users have this application.',
      },
    ],
    roleInventory: [],
    groups: [],
    recommendations: EXAMPLE_RECS,
    missingMemberships: [],
    mappings: [],
    proposedSchema: EXAMPLE_RECS.map((r) => ({
      application: r.application,
      applicationRole: r.role,
      proposedGroup: r.recommendedGroup,
      purpose: 'Example naming only — await live AppRoles before schema approval',
      status: 'example_only' as const,
    })),
    unresolved: [
      'Pending Kissflow credentials or authorized user/group export.',
      'Application membership and AppRoles must be verified independently — activated ≠ all-app access.',
    ],
    errors,
    warning: 'Inventory pending data access. Stage 1 is analysis only — no mutations.',
  };
}

/**
 * Load read-only access inventory for the current application context.
 * Uses account user directory + user detail AppRoles/Groups. No writes.
 */
export async function loadAccessInventory(app: KissflowApplication): Promise<AccessInventoryResult> {
  const resolved = withKissflowCredentials(app);
  const applicationLabel = resolved.displayName || resolved.name || 'Application';

  if (!hasCredentials(resolved)) {
    return buildEmptyPending(resolved, [
      'Kissflow Access Key ID / Secret / Account ID not available for this application.',
    ]);
  }

  const list = await fetchAllKissflowUsers(resolved, { pageSize: 200, maxPages: 25 });
  if (!list.users.length) {
    return {
      ...buildEmptyPending(resolved, list.errors.length ? list.errors : ['No users returned from Kissflow user list.']),
      errors: list.errors.length ? list.errors : ['No users returned from Kissflow user list.'],
    };
  }

  let users = list.users;
  try {
    users = await enrichUsersWithGroups(resolved, users, 6);
  } catch {
    /* keep list payload */
  }
  try {
    users = await enrichWithAppRoles(resolved, users, 6, 150);
  } catch {
    /* keep current enrichment */
  }

  const groupDir = await fetchKissflowGroupDirectory(resolved);
  const apiGroupNames = new Set(groupDir.names.map((n) => n.toLowerCase()));

  const active = users.filter((u) => {
    const s = (u.status || '').toLowerCase();
    return !s || s === 'active' || s === 'activated';
  });

  const userRows: AccessUserRow[] = [];
  const roleBuckets = new Map<string, KissflowUserRecord[]>();
  const groupBuckets = new Map<string, KissflowUserRecord[]>();
  const unresolved: string[] = [...list.errors, ...groupDir.errors.filter((e) => !e.includes('HTTP 404'))];
  let usersWithoutRole = 0;

  for (const u of active) {
    const appRoles = extractAppRoles(u.raw);
    const accountRole = u.role || 'User';

    if (!appRoles.length) {
      usersWithoutRole += 1;
      unresolved.push(
        `${u.email || u.name}: no AppRoles on user detail for this pull — do not infer from account role (${accountRole}).`,
      );
      userRows.push({
        user: u.name,
        email: u.email,
        application: applicationLabel,
        applicationRole: '— (unverified)',
        status: u.status || 'Active',
        accountRole,
      });
    } else {
      for (const role of appRoles) {
        userRows.push({
          user: u.name,
          email: u.email,
          application: applicationLabel,
          applicationRole: role.name,
          status: u.status || 'Active',
          accountRole,
        });
        const key = role.name;
        const bucket = roleBuckets.get(key) || [];
        bucket.push(u);
        roleBuckets.set(key, bucket);
      }
    }

    for (const g of u.groups) {
      const bucket = groupBuckets.get(g) || [];
      bucket.push(u);
      groupBuckets.set(g, bucket);
    }
  }

  // Merge API group directory (even if membership unknown from that call).
  for (const name of groupDir.names) {
    if (!groupBuckets.has(name)) {
      groupBuckets.set(name, []);
    }
  }

  const groups: AccessGroupRow[] = [...groupBuckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, members]) => {
      const onApi = apiGroupNames.has(name.toLowerCase());
      const onUsers = members.length > 0;
      return {
        application: applicationLabel,
        existingGroup: name,
        currentMembers: members.length,
        memberSample: members
          .slice(0, 3)
          .map((m) => m.email || m.name)
          .join(', '),
        status: onUsers
          ? onApi
            ? 'Listed in group API · members from user records'
            : 'Observed on user records'
          : onApi
            ? 'Listed in group API · membership pending detail'
            : 'To verify',
        source: onApi && onUsers ? 'merged' : onApi ? 'group_api' : 'user_records',
      };
    });

  if (!groups.length) {
    unresolved.push(
      'No group memberships found on user records and group list API returned empty. Provide a group export for a complete inventory.',
    );
  }

  const roleInventory: AccessRoleInventoryRow[] = [...roleBuckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([role, members]) => ({
      application: applicationLabel,
      applicationRole: role,
      userCount: members.length,
      userSample: members
        .slice(0, 5)
        .map((m) => m.email || m.name)
        .join(', '),
    }));

  const existingGroupNames = [...groupBuckets.keys()];

  const recommendations: AccessRecommendationRow[] = [];
  const mappings: AccessMappingRow[] = [];
  const missingMemberships: AccessMissingMembershipRow[] = [];
  const proposedSchema: AccessSchemaRow[] = [];

  if (roleBuckets.size) {
    for (const [role, members] of [...roleBuckets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const recommendedGroup = slugGroupName(applicationLabel, role);
      const matchedExisting = existingGroupNames.find((g) => groupNameMatch(g, recommendedGroup));
      const isNewGroup = !matchedExisting;
      recommendations.push({
        application: applicationLabel,
        role,
        recommendedGroup: matchedExisting || recommendedGroup,
        usersToMap: members.length,
        userSample: members
          .slice(0, 4)
          .map((m) => m.email || m.name)
          .join(', '),
        note: matchedExisting
          ? `Reuse existing group "${matchedExisting}"`
          : 'Recommended new application-role group (create only after approval)',
        isNewGroup,
      });

      proposedSchema.push({
        application: applicationLabel,
        applicationRole: role,
        proposedGroup: matchedExisting || recommendedGroup,
        purpose: `Grant ${applicationLabel} access for role ${role} via Notification Engine group assignment`,
        status: matchedExisting ? 'reuse_existing' : 'create_after_approval',
      });

      const targetGroup = matchedExisting || recommendedGroup;
      for (const m of members) {
        const already = m.groups.some((g) => groupNameMatch(g, targetGroup));
        mappings.push({
          user: m.name,
          email: m.email,
          application: applicationLabel,
          applicationRole: role,
          recommendedGroup: targetGroup,
          alreadyInGroup: already,
          actionIfApproved: already ? 'No change — already in expected group' : 'Add to group (after approval only)',
        });
        if (!already) {
          missingMemberships.push({
            user: m.name,
            email: m.email,
            application: applicationLabel,
            applicationRole: role,
            expectedGroup: targetGroup,
            currentGroups: m.groups.join(', ') || '—',
            gap: isNewGroup
              ? 'Expected group missing / user not in recommended group'
              : 'User missing from expected group',
          });
        }
      }
    }
  } else {
    recommendations.push(...EXAMPLE_RECS);
    proposedSchema.push(
      ...EXAMPLE_RECS.map((r) => ({
        application: r.application,
        applicationRole: r.role,
        proposedGroup: r.recommendedGroup,
        purpose: 'Example naming only — await live AppRoles before schema approval',
        status: 'example_only' as const,
      })),
    );
    unresolved.push(
      'No application roles discovered yet — showing naming examples only (PM_Admin, PM_Employee, Finance_Admin, Finance_Approver).',
    );
  }

  const segregation: AccessSegregationRow[] = [
    {
      application: applicationLabel,
      usersWithVerifiedRole: active.length - usersWithoutRole,
      usersWithoutVerifiedRole: usersWithoutRole,
      distinctAppRoles: roleBuckets.size,
      distinctGroups: groupBuckets.size,
      note:
        'Segregation is scoped to verified AppRoles for this application context. Account UserType is not treated as app access.',
    },
  ];

  // Cap verbose unresolved noise
  const uniqueUnresolved = [...new Set(unresolved)].slice(0, 80);

  return {
    ok: true,
    pendingDataAccess: false,
    generatedAt: new Date().toISOString(),
    applicationLabel,
    summary: {
      activatedUsers: active.length,
      userRoleRows: userRows.length,
      groupsObserved: groups.length,
      rolesObserved: roleBuckets.size,
      missingMemberships: missingMemberships.length,
      recommendedNewGroups: recommendations.filter((r) => r.isNewGroup).length,
    },
    users: userRows,
    segregation,
    roleInventory,
    groups,
    recommendations,
    missingMemberships,
    mappings,
    proposedSchema,
    unresolved: uniqueUnresolved,
    errors: list.errors,
    warning:
      'Stage 1 analysis only. Account roles, application roles, and groups are kept separate. No activate/deactivate/group mutations. STOP for approval before schema or NE writes.',
  };
}

function mergeAccessInventoryResults(
  results: AccessInventoryResult[],
  label = 'All system applications',
): AccessInventoryResult {
  if (!results.length) {
    return {
      ok: false,
      pendingDataAccess: true,
      generatedAt: new Date().toISOString(),
      applicationLabel: label,
      summary: {
        activatedUsers: 0,
        userRoleRows: 0,
        groupsObserved: 0,
        rolesObserved: 0,
        missingMemberships: 0,
        recommendedNewGroups: 0,
      },
      users: [],
      segregation: [],
      roleInventory: [],
      groups: [],
      recommendations: [],
      missingMemberships: [],
      mappings: [],
      proposedSchema: [],
      unresolved: ['No applications available in Notification Engine to inventory.'],
      errors: ['No applications available in Notification Engine to inventory.'],
      warning: 'Access inventory uses applications already registered in the system — none were found.',
    };
  }

  if (results.length === 1) return results[0];

  const users = results.flatMap((r) => r.users);
  const segregation = results.flatMap((r) => r.segregation);
  const roleInventory = results.flatMap((r) => r.roleInventory);
  const groups = results.flatMap((r) => r.groups);
  const recommendations = results.flatMap((r) => r.recommendations);
  const missingMemberships = results.flatMap((r) => r.missingMemberships);
  const mappings = results.flatMap((r) => r.mappings);
  const proposedSchema = results.flatMap((r) => r.proposedSchema);
  const unresolved = [...new Set(results.flatMap((r) => r.unresolved))].slice(0, 120);
  const errors = [...new Set(results.flatMap((r) => r.errors))];
  const pendingDataAccess = results.every((r) => r.pendingDataAccess);
  const ok = results.some((r) => r.ok && !r.pendingDataAccess);

  const emailSet = new Set(
    users.map((u) => (u.email || u.user || '').toLowerCase()).filter(Boolean),
  );

  return {
    ok,
    pendingDataAccess,
    generatedAt: new Date().toISOString(),
    applicationLabel: label,
    summary: {
      activatedUsers: emailSet.size,
      userRoleRows: users.length,
      groupsObserved: groups.length,
      rolesObserved: roleInventory.length,
      missingMemberships: missingMemberships.length,
      recommendedNewGroups: recommendations.filter((r) => r.isNewGroup).length,
    },
    users,
    segregation,
    roleInventory,
    groups,
    recommendations,
    missingMemberships,
    mappings,
    proposedSchema,
    unresolved,
    errors,
    warning:
      'Stage 1 analysis only across applications already in Notification Engine. Users are pulled automatically from Kissflow (not entered one-by-one). No mutations.',
  };
}

/**
 * Inventory every application already registered in Notification Engine.
 * One Kissflow credential set; automatic user/AppRole/group discovery per app.
 * Does not require manual per-user entry.
 */
export async function loadAccessInventoryForSystemApps(
  apps: KissflowApplication[],
): Promise<AccessInventoryResult> {
  const unique = apps.filter((app, index, all) => {
    const key = `${app.environment}|${app.appId || app.id}`;
    return all.findIndex((a) => `${a.environment}|${a.appId || a.id}` === key) === index;
  });

  if (!unique.length) {
    return mergeAccessInventoryResults([]);
  }

  const results: AccessInventoryResult[] = [];
  for (const app of unique) {
    results.push(await loadAccessInventory(app));
  }
  return mergeAccessInventoryResults(
    results,
    `All system applications (${unique.length})`,
  );
}
