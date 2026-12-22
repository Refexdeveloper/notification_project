'use strict';

const { getPool, isDatabaseConfigured } = require('./db');
const { resolveKissflowCredentials, kissflowRequest, pickString } = require('./kissflowClient');
const { loadCurrentInventory } = require('./accessInventoryStore');
const { scopeInventory } = require('./accessInventoryBuild');

const SEAT_TARGET = 500;
const NO_REQUEST_MONTHS = 3;
const NO_LOGIN_MONTHS = 4;

function monthsAgo(months) {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d;
}

function emailKey(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Build Drive-style cleanup suggestions from inventory + engagement + mirror activity.
 */
async function buildCleanupSuggestions({
  environment = 'production',
  applicationId = '',
  applicationName = '',
  withAi = false,
  limit = 100,
} = {}) {
  if (!isDatabaseConfigured()) {
    const err = new Error('Database is not configured');
    err.code = 'DATABASE_NOT_CONFIGURED';
    throw err;
  }
  const pool = getPool();
  const current = await loadCurrentInventory(environment);
  if (!current) {
    return {
      seat_target: SEAT_TARGET,
      activated_users: 0,
      overage: 0,
      recommendations_needed: 0,
      suggestions: [],
      generated_at: new Date().toISOString(),
      warning: 'No access inventory snapshot yet. Refresh Access inventory first.',
    };
  }
  const scoped = scopeInventory(current, { applicationId, applicationName });
  const users = Array.isArray(scoped.users) ? scoped.users : [];

  // Unique activated people by email.
  const byEmail = new Map();
  for (const row of users) {
    const email = emailKey(row.email);
    if (!email) continue;
    const prev = byEmail.get(email);
    if (!prev) {
      byEmail.set(email, {
        email,
        user: row.user || email,
        user_id: row.userId || row.user_id || null,
        applications: new Set([row.application].filter(Boolean)),
        roles: new Set([row.applicationRole].filter(Boolean)),
        status: row.status || 'Active',
      });
    } else {
      if (row.application) prev.applications.add(row.application);
      if (row.applicationRole) prev.roles.add(row.applicationRole);
      if (row.userId || row.user_id) prev.user_id = row.userId || row.user_id;
    }
  }

  const emails = [...byEmail.keys()];
  const lastSignInByEmail = new Map();
  const activityByEmail = new Map();

  if (emails.length) {
    try {
      const { rows } = await pool.query(
        `SELECT lower(trim(email)) AS email, max(last_sign_in) AS last_sign_in
         FROM engagement_reporting."user"
         WHERE environment = $1
           AND email IS NOT NULL
           AND lower(trim(email)) = ANY($2::text[])
         GROUP BY 1`,
        [environment, emails],
      );
      for (const row of rows) {
        lastSignInByEmail.set(row.email, row.last_sign_in);
      }
    } catch {
      /* user table may be empty */
    }

    try {
      const { rows } = await pool.query(
        `WITH latest AS (
           SELECT DISTINCT ON (process_id, instance_id)
             requester_email, source_payload, snapshot_at
           FROM engagement_reporting.item
           WHERE environment = $1
           ORDER BY process_id, instance_id, snapshot_at DESC
         )
         SELECT lower(trim(coalesce(
            source_payload->>'_created_by_email',
            source_payload->>'CreatedByEmail',
            source_payload->'_created_by'->>'Email',
            source_payload->'_created_by'->>'email',
            source_payload->>'Requester_Email',
            requester_email
          ))) AS email,
          count(*)::int AS item_count,
          max(CASE
            WHEN source_payload->>'_modified_at' ~ '^\\d{4}-\\d{2}-\\d{2}'
              THEN (source_payload->>'_modified_at')::timestamptz
            ELSE snapshot_at
          END) AS last_activity
         FROM latest
         GROUP BY 1`,
        [environment],
      );
      for (const row of rows) {
        if (!row.email) continue;
        activityByEmail.set(row.email, {
          item_count: Number(row.item_count || 0),
          last_activity: row.last_activity,
        });
      }
    } catch {
      /* mirror may be empty */
    }
  }

  const noRequestCutoff = monthsAgo(NO_REQUEST_MONTHS);
  const noLoginCutoff = monthsAgo(NO_LOGIN_MONTHS);
  const activated = byEmail.size;
  const overage = Math.max(0, activated - SEAT_TARGET);
  const suggestions = [];

  for (const person of byEmail.values()) {
    const lastSignIn = lastSignInByEmail.get(person.email) || null;
    const activity = activityByEmail.get(person.email) || { item_count: 0, last_activity: null };
    const lastActivity = activity.last_activity ? new Date(activity.last_activity) : null;
    const lastLogin = lastSignIn ? new Date(lastSignIn) : null;
    const reasons = [];
    let score = 0;

    if (!lastActivity || lastActivity < noRequestCutoff) {
      reasons.push(`No request / item activity in any app for ≥${NO_REQUEST_MONTHS} months`);
      score += 40;
    }
    if (!lastLogin || lastLogin < noLoginCutoff) {
      reasons.push(`Not logged in for ≥${NO_LOGIN_MONTHS} months`);
      score += 35;
    }
    if (Number(activity.item_count || 0) === 0) {
      reasons.push('Zero data input across apps');
      score += 15;
    } else if (Number(activity.item_count || 0) < 3) {
      reasons.push(`Very low data input (${activity.item_count} items)`);
      score += 8;
    }
    if (!reasons.length) continue;

    suggestions.push({
      email: person.email,
      user: person.user,
      user_id: person.user_id,
      applications: [...person.applications],
      roles: [...person.roles],
      status: person.status,
      last_sign_in: lastSignIn,
      last_activity: activity.last_activity,
      item_count: Number(activity.item_count || 0),
      score,
      reasons,
      rationale: reasons.join('; '),
    });
  }

  suggestions.sort((a, b) => b.score - a.score || a.email.localeCompare(b.email));
  const trimmed = suggestions.slice(0, Math.min(Math.max(Number(limit) || 100, 1), 500));

  if (withAi && trimmed.length) {
    try {
      const { generateModelText } = require('./reportHtmlAi');
      const sample = trimmed.slice(0, 25).map((s) => ({
        email: s.email,
        score: s.score,
        reasons: s.reasons,
        item_count: s.item_count,
        last_sign_in: s.last_sign_in,
      }));
      const ai = await generateModelText({
        systemPrompt:
          'You help Kissflow admins free seats under a 500 activated-user limit. '
          + 'Return JSON array of {email, rationale} only — short, concrete reasons to deactivate or remove from groups.',
        userPrompt: JSON.stringify({ seat_target: SEAT_TARGET, activated, overage, candidates: sample }),
      });
      const text = String(ai?.text || '').trim();
      const match = text.match(/\[[\s\S]*\]/);
      if (match) {
        const arr = JSON.parse(match[0]);
        const byAi = new Map(
          (Array.isArray(arr) ? arr : []).map((row) => [emailKey(row.email), String(row.rationale || '')]),
        );
        for (const s of trimmed) {
          const r = byAi.get(s.email);
          if (r) s.rationale = r;
        }
      }
    } catch {
      /* rule-based rationale remains */
    }
  }

  return {
    seat_target: SEAT_TARGET,
    activated_users: activated,
    overage,
    recommendations_needed: Math.max(overage, Math.min(trimmed.length, overage || 0)),
    suggestions: trimmed,
    generated_at: new Date().toISOString(),
    ai_used: Boolean(withAi),
  };
}

async function auditAccessMutation(pool, entry) {
  try {
    await pool.query(
      `INSERT INTO engagement_reporting.audit_event (event_type, actor, detail)
       VALUES ($1, $2, $3::jsonb)`,
      [
        entry.event_type || 'access_mutation',
        entry.actor || 'admin',
        JSON.stringify(entry.detail || {}),
      ],
    );
  } catch {
    console.warn('[access-cleanup] audit_event write skipped');
  }
}

async function deactivateKissflowUser({ environment, userId, actor }) {
  const creds = await resolveKissflowCredentials(environment);
  const accountId = creds.accountId;
  if (!accountId || !userId) {
    const err = new Error('accountId and userId are required');
    err.code = 'VALIDATION_FAILED';
    throw err;
  }
  const { data } = await kissflowRequest({
    environment,
    credentials: creds,
    method: 'PUT',
    urlPath: `/user/2/${encodeURIComponent(accountId)}/${encodeURIComponent(userId)}`,
    body: { Status: 'Inactive' },
  });
  await auditAccessMutation(getPool(), {
    event_type: 'access_deactivate_user',
    actor,
    detail: { environment, userId, result: 'ok' },
  });
  return { ok: true, user_id: userId, data };
}

async function createKissflowGroup({ environment, name, actor }) {
  const creds = await resolveKissflowCredentials(environment);
  const accountId = creds.accountId;
  if (!accountId || !name) {
    const err = new Error('accountId and name are required');
    err.code = 'VALIDATION_FAILED';
    throw err;
  }
  const { data } = await kissflowRequest({
    environment,
    credentials: creds,
    method: 'POST',
    urlPath: `/group/2/${encodeURIComponent(accountId)}`,
    body: { Name: name, name },
  });
  const groupId = pickString(data, ['_id', 'Id', 'id', 'GroupId']) || null;
  await auditAccessMutation(getPool(), {
    event_type: 'access_create_group',
    actor,
    detail: { environment, name, groupId },
  });
  return { ok: true, group_id: groupId, data };
}

async function addGroupMembers({ environment, groupId, userIds, actor }) {
  const creds = await resolveKissflowCredentials(environment);
  const accountId = creds.accountId;
  const ids = (Array.isArray(userIds) ? userIds : []).map((id) => String(id || '').trim()).filter(Boolean);
  if (!accountId || !groupId || !ids.length) {
    const err = new Error('groupId and userIds are required');
    err.code = 'VALIDATION_FAILED';
    throw err;
  }
  const { data } = await kissflowRequest({
    environment,
    credentials: creds,
    method: 'POST',
    urlPath: `/group/2/${encodeURIComponent(accountId)}/${encodeURIComponent(groupId)}/members`,
    body: { Users: ids, users: ids, MemberIds: ids },
  });
  await auditAccessMutation(getPool(), {
    event_type: 'access_add_group_members',
    actor,
    detail: { environment, groupId, userIds: ids },
  });
  return { ok: true, group_id: groupId, added: ids.length, data };
}

async function removeGroupMember({ environment, groupId, userId, actor }) {
  const creds = await resolveKissflowCredentials(environment);
  const accountId = creds.accountId;
  if (!accountId || !groupId || !userId) {
    const err = new Error('groupId and userId are required');
    err.code = 'VALIDATION_FAILED';
    throw err;
  }
  const { data } = await kissflowRequest({
    environment,
    credentials: creds,
    method: 'DELETE',
    urlPath: `/group/2/${encodeURIComponent(accountId)}/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`,
  });
  await auditAccessMutation(getPool(), {
    event_type: 'access_remove_group_member',
    actor,
    detail: { environment, groupId, userId },
  });
  return { ok: true, group_id: groupId, user_id: userId, data };
}

module.exports = {
  SEAT_TARGET,
  buildCleanupSuggestions,
  deactivateKissflowUser,
  createKissflowGroup,
  addGroupMembers,
  removeGroupMember,
};
