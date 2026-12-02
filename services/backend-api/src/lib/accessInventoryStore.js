'use strict';

/**
 * Persist a read-only Kissflow access inventory into
 * engagement_reporting.kissflow_access_inventory.
 * Never creates groups, changes membership, or activates users.
 */

const crypto = require('crypto');
const { getPool } = require('./db');
const {
  fetchAllKissflowUsers,
  kissflowGetUrl,
  resolveKissflowCredentials,
  pickString,
} = require('./kissflowClient');
const {
  buildAccessInventory,
  extractAppRoles,
  extractGroupNames,
  isActiveStatus,
} = require('./accessInventoryBuild');

const DETAIL_CAP = 200;
const DETAIL_CONCURRENCY = 4;

function snapshotFromRow(row) {
  if (!row) return null;
  return {
    ok: row.status !== 'FAILED',
    pendingDataAccess: false,
    generatedAt: row.completed_at || row.created_at,
    accessRunId: row.access_run_id,
    storedIn: 'postgresql',
    table: 'engagement_reporting.kissflow_access_inventory',
    status: row.status,
    applicationLabel: row.application_label,
    summary: row.summary || {},
    users: row.users || [],
    segregation: row.segregation || [],
    roleInventory: row.role_inventory || [],
    groups: row.groups || [],
    recommendations: row.recommendations || [],
    missingMemberships: row.missing_memberships || [],
    mappings: row.mappings || [],
    proposedSchema: row.proposed_schema || [],
    unresolved: row.unresolved || [],
    errors: row.errors || [],
    warning: row.warning || '',
  };
}

async function loadCurrentInventory(environment) {
  const { rows } = await getPool().query(
    `SELECT *
       FROM engagement_reporting.kissflow_access_inventory
      WHERE environment = $1 AND is_current = true
      LIMIT 1`,
    [environment],
  );
  return snapshotFromRow(rows[0]);
}

async function loadCredentialRow(environment) {
  try {
    const { rows } = await getPool().query(
      `SELECT kissflow_account_id, subdomain, access_key_id, access_key_secret
         FROM engagement_reporting.kissflow_api_credential
        WHERE environment = $1
        LIMIT 1`,
      [environment],
    );
    return rows[0] || null;
  } catch (err) {
    if (/kissflow_api_credential/i.test(String(err.message || ''))) return null;
    throw err;
  }
}

async function resolveInventoryCredentials(environment) {
  const stored = await loadCredentialRow(environment);
  if (stored?.access_key_id && stored?.access_key_secret && stored?.kissflow_account_id) {
    const subdomain =
      stored.subdomain || (environment === 'production' ? 'refexgroup' : 'development-refexgroup');
    return {
      accountId: stored.kissflow_account_id,
      keyId: stored.access_key_id,
      secret: stored.access_key_secret,
      subdomain,
      baseUrl: `https://${subdomain}.kissflow.com`,
      source: 'kissflow_api_credential',
    };
  }
  const fallback = await resolveKissflowCredentials(environment);
  if (fallback?.keyId && fallback?.secret && fallback?.accountId) {
    return { ...fallback, source: 'environment' };
  }
  return null;
}

async function loadRegisteredApps(environment) {
  const { rows } = await getPool().query(
    `SELECT application_id, application_name
       FROM engagement_reporting.application
      WHERE environment = $1 AND is_current = true
      ORDER BY application_name`,
    [environment],
  );
  return rows.map((row) => ({
    applicationId: row.application_id,
    applicationName: row.application_name,
  }));
}

function normalizeListedUser(raw) {
  const userId = pickString(raw, ['_id', 'Id', 'id', 'UserId']);
  return {
    userId,
    name: pickString(raw, ['Name', 'name', 'FirstName']) || pickString(raw, ['Email', 'email']),
    email: pickString(raw, ['Email', 'email', 'UserName']),
    status: pickString(raw, ['Status', 'status', '_status']) || 'Active',
    accountRole: pickString(raw, ['UserType', 'user_type', 'Role', 'role']) || 'User',
    groups: extractGroupNames(raw),
    appRoles: extractAppRoles(raw),
    raw,
  };
}

async function enrichMissingAppRoles({ environment, accountId, credentials, users }) {
  const pending = users.filter((user) => user.userId && !user.appRoles.length);
  if (!pending.length) return { enriched: 0, skipped: 0, appRolesAbsent: false };
  const probe = pending[0];
  try {
    const { data } = await kissflowGetUrl({
      environment,
      credentials,
      urlPath: `/user/2/${encodeURIComponent(accountId)}/${encodeURIComponent(probe.userId)}`,
    });
    const roles = data && typeof data === 'object' ? extractAppRoles(data) : [];
    if (!roles.length && !(data && Object.prototype.hasOwnProperty.call(data, 'AppRoles'))) {
      return { enriched: 0, skipped: pending.length, appRolesAbsent: true };
    }
  } catch {
    return { enriched: 0, skipped: pending.length, appRolesAbsent: false };
  }

  const limited = pending.slice(0, DETAIL_CAP);
  const skipped = Math.max(0, pending.length - limited.length);
  for (let i = 0; i < limited.length; i += DETAIL_CONCURRENCY) {
    const chunk = limited.slice(i, i + DETAIL_CONCURRENCY);
    await Promise.all(
      chunk.map(async (user) => {
        try {
          const { data } = await kissflowGetUrl({
            environment,
            credentials,
            urlPath: `/user/2/${encodeURIComponent(accountId)}/${encodeURIComponent(user.userId)}`,
          });
          if (!data || typeof data !== 'object') return;
          const groups = extractGroupNames(data);
          const roles = extractAppRoles(data);
          user.groups = groups.length ? groups : user.groups;
          user.appRoles = roles.length ? roles : user.appRoles;
          user.status = pickString(data, ['Status', 'status']) || user.status;
          user.accountRole = pickString(data, ['UserType', 'user_type', '_user_type']) || user.accountRole;
          user.name = pickString(data, ['Name', 'name']) || user.name;
          user.email = pickString(data, ['Email', 'email']) || user.email;
        } catch {
          /* keep the list row */
        }
      }),
    );
  }
  return { enriched: limited.length, skipped, appRolesAbsent: false };
}

function listItems(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    return data.Data || data.data || data.Groups || data.groups || data.Items || data.items || [];
  }
  return [];
}

async function fetchGroupDirectory({ environment, accountId, credentials, usersById }) {
  const groups = [];
  const errors = [];
  const seen = new Set();
  for (let page = 1; page <= 20; page += 1) {
    let data;
    try {
      const res = await kissflowGetUrl({
        environment,
        credentials,
        urlPath: `/group/2/${encodeURIComponent(accountId)}/list?page_number=${page}&page_size=200`,
      });
      data = res.data;
    } catch (err) {
      if (page === 1 && err.status !== 404) errors.push(`Group list: ${err.message}`);
      break;
    }
    const items = listItems(data);
    if (!items.length) break;
    for (const item of items) {
      const name = pickString(item, ['Name', 'name', 'DisplayName', 'Title', 'GroupName']);
      const id = pickString(item, ['_id', 'Id', 'id']);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const reportedCount = Number(item.UserCount ?? item.user_count);
      groups.push({
        id,
        name,
        reportedCount: Number.isFinite(reportedCount) ? reportedCount : 0,
        members: [],
      });
    }
    if (items.length < 200) break;
  }

  for (const group of groups) {
    if (!group.id) continue;
    const members = [];
    for (let page = 1; page <= 20; page += 1) {
      try {
        const { data } = await kissflowGetUrl({
          environment,
          credentials,
          urlPath: `/group/2/${encodeURIComponent(accountId)}/${encodeURIComponent(group.id)}/members?page_number=${page}&page_size=200`,
        });
        const items = listItems(data);
        if (!items.length) break;
        for (const item of items) {
          const userId = pickString(item, ['_id', 'Id', 'id']);
          const known = userId ? usersById.get(userId) : null;
          members.push({
            userId,
            name: (known && known.name) || pickString(item, ['Name', 'name']) || '',
            email: (known && known.email) || pickString(item, ['Email', 'email']) || '',
            groups: [group.name],
          });
        }
        if (items.length < 200) break;
      } catch (err) {
        if (err.status !== 404) errors.push(`Group members ${group.name}: ${err.message}`);
        break;
      }
    }
    group.members = members;
  }

  return { groups, errors };
}

async function insertSnapshot(environment, status, built, { makeCurrent }) {
  const accessRunId = `access_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (makeCurrent) {
      await client.query(
        `UPDATE engagement_reporting.kissflow_access_inventory
            SET is_current = false
          WHERE environment = $1 AND is_current = true`,
        [environment],
      );
    }
    await client.query(
      `INSERT INTO engagement_reporting.kissflow_access_inventory (
          access_run_id, environment, is_current, status, completed_at, application_label,
          summary, users, segregation, role_inventory, groups, recommendations,
          missing_memberships, mappings, proposed_schema, unresolved, errors, warning
        ) VALUES (
          $1, $2, $3, $4, now(), $5,
          $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb,
          $12::jsonb, $13::jsonb, $14::jsonb, $15::jsonb, $16::jsonb, $17
        )`,
      [
        accessRunId,
        environment,
        Boolean(makeCurrent),
        status,
        built.applicationLabel,
        JSON.stringify(built.summary || {}),
        JSON.stringify(built.users || []),
        JSON.stringify(built.segregation || []),
        JSON.stringify(built.roleInventory || []),
        JSON.stringify(built.groups || []),
        JSON.stringify(built.recommendations || []),
        JSON.stringify(built.missingMemberships || []),
        JSON.stringify(built.mappings || []),
        JSON.stringify(built.proposedSchema || []),
        JSON.stringify(built.unresolved || []),
        JSON.stringify(built.errors || []),
        built.warning || null,
      ],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return accessRunId;
}

/**
 * Pull Kissflow users, AppRoles, and groups. Write only kissflow_access_inventory.
 * A failed pull does not replace the current snapshot.
 */
async function refreshAccessInventory(environment) {
  const startedAt = new Date().toISOString();
  const credentials = await resolveInventoryCredentials(environment);
  if (!credentials) {
    const err = new Error(
      'Kissflow credentials are not in kissflow_api_credential and no environment fallback is configured.',
    );
    err.code = 'KISSFLOW_CREDENTIALS_MISSING';
    err.status = 503;
    throw err;
  }

  const apps = await loadRegisteredApps(environment);
  const errors = [];
  let rawUsers = [];
  try {
    rawUsers = await fetchAllKissflowUsers({
      environment,
      accountId: credentials.accountId,
      credentials,
    });
  } catch (err) {
    errors.push(err.message || 'Kissflow user list failed');
  }

  let users = rawUsers.map(normalizeListedUser).filter((user) => isActiveStatus(user.status));
  let detailNote = '';
  if (users.length) {
    try {
      const detail = await enrichMissingAppRoles({
        environment,
        accountId: credentials.accountId,
        credentials,
        users,
      });
      if (detail.appRolesAbsent) {
        detailNote =
          'Kissflow user detail has no AppRoles field. Account Roles were left separate and no application access was inferred.';
      } else if (detail.skipped) {
        detailNote = `AppRole detail fetched for ${detail.enriched} users; ${detail.skipped} left unverified this run (rate-limit guard).`;
      }
    } catch (err) {
      errors.push(err.message || 'User detail enrichment failed');
    }
  }

  const usersById = new Map(users.filter((user) => user.userId).map((user) => [user.userId, user]));
  const groupDir = await fetchGroupDirectory({
    environment,
    accountId: credentials.accountId,
    credentials,
    usersById,
  });
  errors.push(...groupDir.errors);

  const built = buildAccessInventory({
    apps,
    users,
    groupNames: (groupDir.groups || []).map((group) => group.name),
    groupDirectory: groupDir.groups || [],
    errors,
  });
  if (detailNote) built.unresolved = [detailNote, ...(built.unresolved || [])].slice(0, 80);
  const everyone = (groupDir.groups || []).find((group) => String(group.name || '').toLowerCase() === 'everyone');
  if (everyone && everyone.reportedCount > users.length) {
    built.unresolved = [
      `Kissflow group Everyone reports ${everyone.reportedCount} users. This pull listed ${users.length} from the active user directory.`,
      ...(built.unresolved || []),
    ].slice(0, 80);
  }
  built.generatedAt = startedAt;

  const hasRows = (built.users || []).length > 0 || (built.groups || []).length > 0;
  const status = !hasRows && errors.length ? 'FAILED' : errors.length ? 'PARTIAL' : 'COMPLETED';
  const makeCurrent = status !== 'FAILED';
  const accessRunId = await insertSnapshot(environment, status, built, { makeCurrent });

  if (!makeCurrent) {
    return {
      ...built,
      ok: false,
      pendingDataAccess: false,
      generatedAt: new Date().toISOString(),
      accessRunId,
      storedIn: 'postgresql',
      table: 'engagement_reporting.kissflow_access_inventory',
      refreshed: true,
      replacedCurrent: false,
      warning: 'Kissflow pull failed. The previous snapshot, if any, was left in place.',
    };
  }

  const current = await loadCurrentInventory(environment);
  return {
    ...(current || built),
    accessRunId: current?.accessRunId || accessRunId,
    refreshed: true,
    replacedCurrent: true,
  };
}

function isMissingInventoryTable(err) {
  return /kissflow_access_inventory/i.test(String(err?.message || ''));
}

module.exports = {
  loadCurrentInventory,
  refreshAccessInventory,
  isMissingInventoryTable,
  snapshotFromRow,
};
