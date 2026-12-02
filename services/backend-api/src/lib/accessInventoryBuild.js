'use strict';

/**
 * Pure Kissflow access-inventory builder.
 * Read-only. Does not call Kissflow or PostgreSQL.
 * Account roles (UserType) are never treated as application access.
 */

const EXAMPLE_RECS = [
  {
    application: 'Project Management',
    role: 'Admin',
    recommendedGroup: 'PM_Admin',
    usersToMap: 0,
    userSample: 'Naming example only',
    note: 'Example — not a confirmed live group',
    isNewGroup: false,
    exampleOnly: true,
  },
  {
    application: 'Project Management',
    role: 'Employee',
    recommendedGroup: 'PM_Employee',
    usersToMap: 0,
    userSample: 'Naming example only',
    note: 'Example — not a confirmed live group',
    isNewGroup: false,
    exampleOnly: true,
  },
  {
    application: 'Finance',
    role: 'Admin',
    recommendedGroup: 'Finance_Admin',
    usersToMap: 0,
    userSample: 'Naming example only',
    note: 'Example — not a confirmed live group',
    isNewGroup: false,
    exampleOnly: true,
  },
  {
    application: 'Finance',
    role: 'Approver',
    recommendedGroup: 'Finance_Approver',
    usersToMap: 0,
    userSample: 'Naming example only',
    note: 'Example — not a confirmed live group',
    isNewGroup: false,
    exampleOnly: true,
  },
];

function pickString(obj, keys) {
  if (obj == null || typeof obj !== 'object') return '';
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    if (val && typeof val === 'object') {
      const nested = val.Name || val.name || val.Title || val._id || val.Id || val.id;
      if (typeof nested === 'string' && nested.trim()) return nested.trim();
    }
  }
  return '';
}

function uniqueStrings(values) {
  const seen = new Set();
  const out = [];
  for (const raw of values || []) {
    const value = String(raw || '').trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function extractGroupNames(raw) {
  const names = [];
  const push = (val) => {
    if (!val) return;
    if (typeof val === 'string' && val.trim()) {
      names.push(val.trim());
      return;
    }
    if (Array.isArray(val)) {
      val.forEach(push);
      return;
    }
    if (typeof val === 'object') {
      const kind = pickString(val, ['Kind', 'kind']);
      if (kind && !/group/i.test(kind)) return;
      const label = pickString(val, ['Name', 'name', 'Title', 'DisplayName', 'GroupName']);
      if (label) names.push(label);
    }
  };
  if (raw && typeof raw === 'object') {
    for (const key of ['Groups', 'groups', 'UserGroups', 'user_groups', 'Group', 'GroupList']) {
      if (key in raw) push(raw[key]);
    }
  }
  return uniqueStrings(names);
}

function extractAppRoles(raw) {
  const out = [];
  const push = (val) => {
    if (!val) return;
    if (Array.isArray(val)) {
      val.forEach(push);
      return;
    }
    if (typeof val === 'string' && val.trim()) {
      out.push({
        id: val.trim(),
        name: val.trim(),
        applicationId: '',
        applicationName: '',
      });
      return;
    }
    if (typeof val === 'object') {
      const name = pickString(val, ['Name', 'name', 'Title', 'DisplayName', 'RoleName']);
      if (!name) return;
      const id = pickString(val, ['_id', 'Id', 'id']) || name;
      let applicationId = pickString(val, [
        '_application_id',
        'ApplicationId',
        'application_id',
        'AppId',
        'Application_Id',
      ]);
      let applicationName = pickString(val, ['ApplicationName', 'application_name', 'AppName']);
      const appObj = val.Application || val.application || val.App || val._application;
      if (appObj && typeof appObj === 'object') {
        applicationId = applicationId || pickString(appObj, ['_id', 'Id', 'id']);
        applicationName = applicationName || pickString(appObj, ['Name', 'name', 'Title']);
      }
      out.push({ id, name, applicationId, applicationName });
    }
  };

  if (raw && typeof raw === 'object') {
    for (const key of ['AppRoles', 'app_roles', 'ApplicationRoles']) {
      if (key in raw) push(raw[key]);
    }
  }

  const seen = new Set();
  return out.filter((role) => {
    const key = `${role.applicationId}|${role.applicationName}|${role.name}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function slugGroupName(appLabel, role) {
  const appPart = String(appLabel || '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .split('_')
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1).toLowerCase())
    .join('');
  const rolePart = String(role || '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const compactApp =
    appPart.replace(/Management/gi, '').replace(/Tracker/gi, '').replace(/Service/gi, '').slice(0, 24) ||
    'App';
  return `${compactApp}_${rolePart}`.replace(/__+/g, '_');
}

function groupNameMatch(existing, recommended) {
  const a = String(existing || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const b = String(recommended || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function isActiveStatus(status) {
  const value = String(status || '').trim().toLowerCase();
  return !value || value === 'active' || value === 'activated';
}

function matchRegisteredApp(role, apps) {
  const id = String(role.applicationId || '').trim().toLowerCase();
  const name = String(role.applicationName || '').trim().toLowerCase();
  if (id) {
    const byId = apps.find((app) => String(app.applicationId || '').trim().toLowerCase() === id);
    if (byId) return byId;
  }
  if (name) {
    const byName = apps.find((app) => {
      const label = String(app.applicationName || '').trim().toLowerCase();
      return label && (label === name || label.includes(name) || name.includes(label));
    });
    if (byName) return byName;
  }
  return null;
}

function sample(users, limit = 4) {
  return users
    .slice(0, limit)
    .map((user) => user.email || user.name)
    .filter(Boolean)
    .join(', ');
}

/**
 * @param {{
 *   apps: { applicationId: string, applicationName: string }[],
 *   users: { userId: string, name: string, email: string, status: string, accountRole: string, groups: string[], appRoles: object[] }[],
 *   groupNames?: string[],
 *   errors?: string[],
 * }} input
 */
function buildAccessInventory(input) {
  const apps = Array.isArray(input.apps) ? input.apps : [];
  const errors = uniqueStrings(input.errors || []);
  const unresolved = [];
  const active = (input.users || []).filter((user) => isActiveStatus(user.status));

  const userRows = [];
  const roleBuckets = new Map();
  const groupBuckets = new Map();
  const reportedGroupCounts = new Map();
  let usersMissingAppRole = 0;

  for (const user of active) {
    const accountRole = user.accountRole || 'User';
    const roles = Array.isArray(user.appRoles) ? user.appRoles : [];
    let matched = 0;

    if (!roles.length) {
      usersMissingAppRole += 1;
      userRows.push({
        user: user.name || '',
        userId: user.userId || user.user_id || '',
        email: user.email || '',
        application: '— (unverified)',
        applicationId: '',
        applicationRole: '— (unverified)',
        status: user.status || 'Active',
        accountRole,
      });
    }

    for (const role of roles) {
      const app = matchRegisteredApp(role, apps);
      if (!app) {
        const where = role.applicationName || role.applicationId || 'no application id on AppRole';
        unresolved.push(
          `${user.email || user.name}: AppRole "${role.name}" is not verified for a Notification Engine application (${where}).`,
        );
        userRows.push({
          user: user.name || '',
          userId: user.userId || user.user_id || '',
          email: user.email || '',
          application: '— (unverified)',
          applicationId: '',
          applicationRole: role.name,
          status: user.status || 'Active',
          accountRole,
        });
        continue;
      }
      matched += 1;
      userRows.push({
        user: user.name || '',
        userId: user.userId || user.user_id || '',
        email: user.email || '',
        application: app.applicationName,
        applicationId: app.applicationId,
        applicationRole: role.name,
        status: user.status || 'Active',
        accountRole,
      });
      const bucketKey = `${app.applicationId}|${role.name}`;
      const bucket = roleBuckets.get(bucketKey) || {
        applicationId: app.applicationId,
        application: app.applicationName,
        role: role.name,
        members: [],
      };
      bucket.members.push(user);
      roleBuckets.set(bucketKey, bucket);
    }

    if (roles.length && matched === 0) {
      /* already recorded as unverified rows */
    }

    for (const groupName of user.groups || []) {
      const bucket = groupBuckets.get(groupName) || [];
      bucket.push(user);
      groupBuckets.set(groupName, bucket);
    }
  }

  for (const name of input.groupNames || []) {
    if (!groupBuckets.has(name)) groupBuckets.set(name, []);
  }
  for (const group of input.groupDirectory || []) {
    const name = String(group.name || '').trim();
    if (!name) continue;
    const bucket = groupBuckets.get(name) || [];
    for (const member of group.members || []) {
      const key = String(member.email || member.userId || member.name || '').toLowerCase();
      if (!key || bucket.some((row) => String(row.email || row.userId || row.name || '').toLowerCase() === key)) {
        continue;
      }
      bucket.push(member);
    }
    groupBuckets.set(name, bucket);
    if (Number.isFinite(group.reportedCount)) reportedGroupCounts.set(name, group.reportedCount);
  }

  const apiGroupNames = new Set(
    [...(input.groupNames || []), ...(input.groupDirectory || []).map((group) => group.name)]
      .map((name) => String(name || '').trim().toLowerCase())
      .filter(Boolean),
  );
  const existingGroupNames = [...groupBuckets.keys()];

  const recommendations = [];
  const mappings = [];
  const missingMemberships = [];
  const proposedSchema = [];

  if (roleBuckets.size) {
    for (const bucket of [...roleBuckets.values()].sort((a, b) =>
      `${a.application}|${a.role}`.localeCompare(`${b.application}|${b.role}`),
    )) {
      const recommendedGroup = slugGroupName(bucket.application, bucket.role);
      const matchedExisting = existingGroupNames.find((name) => groupNameMatch(name, recommendedGroup));
      const isNewGroup = !matchedExisting;
      const targetGroup = matchedExisting || recommendedGroup;
      recommendations.push({
        application: bucket.application,
        applicationId: bucket.applicationId,
        role: bucket.role,
        recommendedGroup: targetGroup,
        usersToMap: bucket.members.length,
        userSample: sample(bucket.members),
        note: matchedExisting
          ? `Reuse existing group "${matchedExisting}"`
          : bucket.role === 'Member'
            ? 'Users already stored on this connected application. Named AppRole was not on the user list. Create the group only after approval.'
            : 'Recommended new application-role group (create only after approval)',
        isNewGroup,
        exampleOnly: false,
      });
      proposedSchema.push({
        application: bucket.application,
        applicationId: bucket.applicationId,
        applicationRole: bucket.role,
        proposedGroup: targetGroup,
        purpose: `Grant ${bucket.application} access for role ${bucket.role} via Notification Engine group assignment`,
        status: matchedExisting ? 'reuse_existing' : 'create_after_approval',
      });
      for (const member of bucket.members) {
        const already = (member.groups || []).some((name) => groupNameMatch(name, targetGroup));
        mappings.push({
          user: member.name || '',
          email: member.email || '',
          application: bucket.application,
          applicationId: bucket.applicationId,
          applicationRole: bucket.role,
          recommendedGroup: targetGroup,
          alreadyInGroup: already,
          actionIfApproved: already
            ? 'No change — already in expected group'
            : 'Add to group (after approval only)',
        });
        if (!already) {
          missingMemberships.push({
            user: member.name || '',
            email: member.email || '',
            application: bucket.application,
            applicationId: bucket.applicationId,
            applicationRole: bucket.role,
            expectedGroup: targetGroup,
            currentGroups: (member.groups || []).join(', ') || '—',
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
      ...EXAMPLE_RECS.map((row) => ({
        application: row.application,
        applicationId: '',
        applicationRole: row.role,
        proposedGroup: row.recommendedGroup,
        purpose: 'Example naming only — await live AppRoles before schema approval',
        status: 'example_only',
      })),
    );
    unresolved.push(
      'No application roles verified against Notification Engine applications — showing naming examples only (PM_Admin, PM_Employee, Finance_Admin, Finance_Approver).',
    );
  }

  if (usersMissingAppRole && usersMissingAppRole === active.length) {
    unresolved.push(
      `${usersMissingAppRole} activated users have no AppRoles on the Kissflow user record. Account role (UserType / Roles) was not treated as application access.`,
    );
  } else if (usersMissingAppRole) {
    unresolved.push(
      `${usersMissingAppRole} activated users have no AppRoles. They are listed as unverified and were not copied onto every application.`,
    );
  }

  if (!groupBuckets.size) {
    unresolved.push(
      'No group memberships found on user records and group list API returned empty.',
    );
  }

  const groups = [...groupBuckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, members]) => {
      const onApi = apiGroupNames.has(name.toLowerCase());
      const onUsers = members.length > 0;
      const matchedRec = recommendations.find(
        (row) => !row.exampleOnly && groupNameMatch(name, row.recommendedGroup),
      );
      const reported = reportedGroupCounts.get(name) || 0;
      const loaded = members.length;
      return {
        application: matchedRec ? matchedRec.application : 'Account',
        applicationId: matchedRec ? matchedRec.applicationId : '',
        existingGroup: name,
        currentMembers: Math.max(loaded, reported),
        memberSample: sample(members, 3),
        status: loaded
          ? onApi
            ? reported > loaded
              ? 'Listed in group API · member list shorter than UserCount'
              : 'Listed in group API · members loaded'
            : 'Observed on user records'
          : onApi
            ? 'Listed in group API · membership pending detail'
            : 'To verify',
        source: onApi && onUsers ? 'merged' : onApi ? 'group_api' : 'user_records',
      };
    });

  const roleInventory = [...roleBuckets.values()]
    .sort((a, b) => `${a.application}|${a.role}`.localeCompare(`${b.application}|${b.role}`))
    .map((bucket) => ({
      application: bucket.application,
      applicationId: bucket.applicationId,
      applicationRole: bucket.role,
      userCount: bucket.members.length,
      userSample: sample(bucket.members, 5),
    }));

  const segregation = apps.map((app) => {
    const onApp = new Set();
    const named = new Set();
    for (const row of userRows) {
      if (row.applicationId !== app.applicationId) continue;
      const key = (row.email || row.user || '').toLowerCase();
      if (!key) continue;
      onApp.add(key);
      if (
        row.applicationRole
        && row.applicationRole !== 'Member'
        && row.applicationRole !== '— (unverified)'
      ) {
        named.add(key);
      }
    }
    const distinctRoles = roleInventory.filter((row) => row.applicationId === app.applicationId).length;
    const distinctGroups = groups.filter((row) => row.applicationId === app.applicationId).length;
    return {
      application: app.applicationName,
      applicationId: app.applicationId,
      usersWithVerifiedRole: named.size,
      usersWithoutVerifiedRole: Math.max(0, onApp.size - named.size),
      distinctAppRoles: distinctRoles,
      distinctGroups,
      note: 'Users are already stored on this connected application. A named AppRole counts as verified. Member means the stored list had no role name.',
    };
  });

  const emailSet = new Set(
    active.map((user) => (user.email || user.name || '').toLowerCase()).filter(Boolean),
  );

  return {
    ok: active.length > 0 || apps.length > 0,
    pendingDataAccess: false,
    applicationLabel: apps.length
      ? `All system applications (${apps.length})`
      : 'No registered applications',
    summary: {
      activatedUsers: emailSet.size,
      userRoleRows: userRows.length,
      groupsObserved: groups.length,
      rolesObserved: roleBuckets.size,
      missingMemberships: missingMemberships.length,
      recommendedNewGroups: recommendations.filter((row) => row.isNewGroup && !row.exampleOnly).length,
    },
    users: userRows,
    segregation,
    roleInventory,
    groups,
    recommendations,
    missingMemberships,
    mappings,
    proposedSchema,
    unresolved: uniqueStrings(unresolved).slice(0, 80),
    errors,
    warning:
      'Stage 1 analysis only. Stored in kissflow_access_inventory. Account roles, application roles, and groups stay separate. No activate, deactivate, or group writes.',
  };
}

function scopeInventory(snapshot, { applicationId = '', applicationName = '' } = {}) {
  const id = String(applicationId || '').trim().toLowerCase();
  const name = String(applicationName || '').trim().toLowerCase();
  if (!id && !name) return snapshot;

  const match = (row) => {
    const rowId = String(row?.applicationId || '').trim().toLowerCase();
    const rowName = String(row?.application || '').trim().toLowerCase();
    if (id && rowId && rowId === id) return true;
    if (name && rowName && (rowName === name || rowName.includes(name) || name.includes(rowName))) return true;
    if (id && rowName === id) return true;
    return false;
  };

  const users = (snapshot.users || []).filter(match);
  const segregation = (snapshot.segregation || []).filter(match);
  const roleInventory = (snapshot.roleInventory || []).filter(match);
  const groups = (snapshot.groups || []).filter(match);
  const recommendations = (snapshot.recommendations || []).filter(match);
  const missingMemberships = (snapshot.missingMemberships || []).filter(match);
  const mappings = (snapshot.mappings || []).filter(match);
  const proposedSchema = (snapshot.proposedSchema || []).filter(match);
  const label = applicationName || segregation[0]?.application || applicationId || snapshot.applicationLabel;
  const emails = new Set(users.map((row) => (row.email || row.user || '').toLowerCase()).filter(Boolean));

  return {
    ...snapshot,
    applicationLabel: label,
    summary: {
      activatedUsers: emails.size,
      userRoleRows: users.length,
      groupsObserved: groups.length,
      rolesObserved: roleInventory.length,
      missingMemberships: missingMemberships.length,
      recommendedNewGroups: recommendations.filter((row) => row.isNewGroup && !row.exampleOnly).length,
    },
    users,
    segregation,
    roleInventory,
    groups,
    recommendations,
    missingMemberships,
    mappings,
    proposedSchema,
  };
}

module.exports = {
  EXAMPLE_RECS,
  extractAppRoles,
  extractGroupNames,
  slugGroupName,
  groupNameMatch,
  isActiveStatus,
  buildAccessInventory,
  scopeInventory,
  pickString,
};
