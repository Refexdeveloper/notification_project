'use strict';

/**
 * Persist a read-only Kissflow access inventory into
 * engagement_reporting.kissflow_access_inventory.
 * Never creates groups, changes membership, or activates users.
 */

const crypto = require('crypto');
const { getPool } = require('./db');
const {
  kissflowGetUrl,
  resolveKissflowCredentials,
  pickString,
} = require('./kissflowClient');
const {
  buildAccessInventory,
  isActiveStatus,
} = require('./accessInventoryBuild');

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

function roleNamesFromCache(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean);
  }
  return [];
}

function isRawRoleId(value) {
  return /^Ro[A-Za-z0-9_-]{6,}$/.test(String(value || '').trim());
}

/**
 * Users already stored for applications connected in Notification Engine.
 * Does not read the whole Kissflow account directory.
 */
async function loadConnectedAppUsers(environment) {
  const { rows } = await getPool().query(
    `SELECT a.application_id,
            a.application_name,
            NULLIF(item->>'user_id', '') AS user_id,
            NULLIF(item->>'user_name', '') AS user_name,
            NULLIF(item->>'email', '') AS email,
            COALESCE(NULLIF(item->>'active_status', ''), 'Active') AS status,
            NULLIF(item->>'user_type', '') AS account_role,
            COALESCE(item->'role_names', '[]'::jsonb) AS role_names
       FROM engagement_reporting.application a
       CROSS JOIN LATERAL jsonb_array_elements(
         COALESCE(a.source_payload->'engagement_cache'->'items', '[]'::jsonb)
       ) item
      WHERE a.environment = $1
        AND a.is_current = true`,
    [environment],
  );

  const { rows: roleRows } = await getPool().query(
    `SELECT pu.application_id,
            pu.user_id,
            COALESCE(NULLIF(p.principal_name, ''), p.principal_id) AS role_name
       FROM engagement_reporting.principal_user pu
       JOIN engagement_reporting.principal p
         ON p.environment = pu.environment
        AND p.application_id = pu.application_id
        AND p.principal_id = pu.principal_id
        AND p.principal_type = pu.principal_type
      WHERE pu.environment = $1
        AND pu.valid_to IS NULL
        AND pu.principal_type = 'APP_ROLE'
        AND p.is_current = true`,
    [environment],
  );

  const rolesByUserApp = new Map();
  for (const row of roleRows) {
    if (!row.role_name || isRawRoleId(row.role_name)) continue;
    const key = `${row.application_id}|${row.user_id}`;
    const list = rolesByUserApp.get(key) || [];
    list.push(row.role_name);
    rolesByUserApp.set(key, list);
  }

  return rows
    .filter((row) => row.user_id || row.email || row.user_name)
    .map((row) => {
      const storedRoles = [
        ...roleNamesFromCache(row.role_names),
        ...(rolesByUserApp.get(`${row.application_id}|${row.user_id}`) || []),
      ].filter((name) => name && !isRawRoleId(name));
      const uniqueRoles = [...new Set(storedRoles)];
      const roleList = uniqueRoles.length ? uniqueRoles : ['Member'];
      return {
        userId: row.user_id || '',
        name: row.user_name || row.email || '',
        email: row.email || '',
        status: row.status || 'Active',
        accountRole: row.account_role || 'User',
        groups: [],
        appRoles: roleList.map((name) => ({
          id: name,
          name,
          applicationId: row.application_id,
          applicationName: row.application_name,
        })),
      };
    });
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
  const apps = await loadRegisteredApps(environment);
  const errors = [];
  const users = (await loadConnectedAppUsers(environment)).filter((user) => isActiveStatus(user.status));
  if (!users.length && !credentials) {
    const err = new Error(
      'No stored users on connected applications, and Kissflow credentials are not available.',
    );
    err.code = 'KISSFLOW_CREDENTIALS_MISSING';
    err.status = 503;
    throw err;
  }

  const detailNote = users.length
    ? `Users were taken from the ${apps.length} applications already connected in Notification Engine (${users.length} stored user rows). A user is listed only on those applications, not on every app.`
    : '';

  const usersById = new Map(users.filter((user) => user.userId).map((user) => [user.userId, user]));
  let groupDir = { groups: [], errors: [] };
  if (credentials) {
    groupDir = await fetchGroupDirectory({
      environment,
      accountId: credentials.accountId,
      credentials,
      usersById,
    });
    errors.push(...groupDir.errors);
  } else {
    errors.push('Kissflow credentials unavailable. Existing groups were not refreshed.');
  }

  const groupsByKey = new Map();
  for (const group of groupDir.groups || []) {
    for (const member of group.members || []) {
      for (const key of [member.userId, member.email].filter(Boolean)) {
        const id = String(key).toLowerCase();
        const list = groupsByKey.get(id) || [];
        list.push(group.name);
        groupsByKey.set(id, list);
      }
    }
  }
  for (const user of users) {
    const names = [
      ...(groupsByKey.get(String(user.userId || '').toLowerCase()) || []),
      ...(groupsByKey.get(String(user.email || '').toLowerCase()) || []),
    ];
    user.groups = [...new Set(names)];
  }

  const built = buildAccessInventory({
    apps,
    users,
    groupNames: (groupDir.groups || []).map((group) => group.name),
    groupDirectory: groupDir.groups || [],
    errors,
  });
  if (detailNote) built.unresolved = [detailNote, ...(built.unresolved || [])].slice(0, 80);
  const everyone = (groupDir.groups || []).find((group) => String(group.name || '').toLowerCase() === 'everyone');
  if (everyone) {
    built.unresolved = [
      `Kissflow group Everyone reports ${everyone.reportedCount} account users. This inventory uses only users already stored on connected applications.`,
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
