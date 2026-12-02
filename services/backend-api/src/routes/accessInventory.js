'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { resolveSession } = require('../lib/session');
const { isAdminRole } = require('../lib/platformUsers');
const { isDatabaseConfigured } = require('../lib/db');
const { normalizeEnvironment } = require('../lib/kissflowClient');
const { scopeInventory } = require('../lib/accessInventoryBuild');
const {
  loadCurrentInventory,
  refreshAccessInventory,
  isMissingInventoryTable,
} = require('../lib/accessInventoryStore');
const {
  buildCleanupSuggestions,
  deactivateKissflowUser,
  createKissflowGroup,
  addGroupMembers,
  removeGroupMember,
} = require('../lib/accessCleanup');

const router = express.Router();

async function requireAdmin(req, res) {
  const session = await resolveSession(req);
  if (!session) {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in required', 401);
    return null;
  }
  if (process.env.NODE_ENV === 'production' && session.source === 'dev_stub') {
    fail(
      res,
      req.correlationId,
      'UNAUTHENTICATED',
      'Sign in with an Admin account to view the access inventory',
      401,
    );
    return null;
  }
  if (!isAdminRole(session.role)) {
    fail(res, req.correlationId, 'FORBIDDEN', 'Only Admin users can view the access inventory', 403);
    return null;
  }
  return session;
}

function emptyPending(message) {
  return {
    ok: false,
    pendingDataAccess: true,
    generatedAt: new Date().toISOString(),
    storedIn: 'postgresql',
    table: 'engagement_reporting.kissflow_access_inventory',
    applicationLabel: 'Access inventory',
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
    unresolved: [message],
    errors: [],
    warning: message,
  };
}

/**
 * GET /access/inventory?environment=production&applicationId=
 * Returns the current stored snapshot. Does not call Kissflow.
 */
router.get('/inventory', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL required', 503);
  }
  const environment = normalizeEnvironment(req.query.environment || 'production');
  try {
    const current = await loadCurrentInventory(environment);
    if (!current) {
      return ok(
        res,
        req.correlationId,
        emptyPending(
          'No access snapshot yet. Use Refresh inventory to pull Kissflow read-only into kissflow_access_inventory.',
        ),
      );
    }
    const scoped = scopeInventory(current, {
      applicationId: req.query.applicationId || req.query.application_id || '',
      applicationName: req.query.applicationName || req.query.application_name || '',
    });
    return ok(res, req.correlationId, scoped);
  } catch (err) {
    if (isMissingInventoryTable(err)) {
      return fail(
        res,
        req.correlationId,
        'SCHEMA_NOT_MIGRATED',
        'Run db/migrations/005-kissflow-access-inventory.sql on the existing engagement_reporting database',
        503,
      );
    }
    return fail(res, req.correlationId, 'ACCESS_INVENTORY_READ_FAILED', err.message, 500, true);
  }
});

/**
 * POST /access/inventory/refresh
 * Read-only Kissflow pull. Writes only kissflow_access_inventory.
 */
router.post('/inventory/refresh', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL required', 503);
  }
  const environment = normalizeEnvironment(
    (req.body && req.body.environment) || req.query.environment || 'production',
  );
  try {
    const refreshed = await refreshAccessInventory(environment);
    const scoped = scopeInventory(refreshed, {
      applicationId: req.query.applicationId || req.body?.applicationId || '',
      applicationName: req.query.applicationName || req.body?.applicationName || '',
    });
    return ok(res, req.correlationId, scoped);
  } catch (err) {
    if (isMissingInventoryTable(err)) {
      return fail(
        res,
        req.correlationId,
        'SCHEMA_NOT_MIGRATED',
        'Run db/migrations/005-kissflow-access-inventory.sql on the existing engagement_reporting database',
        503,
      );
    }
    return fail(
      res,
      req.correlationId,
      err.code || 'ACCESS_INVENTORY_REFRESH_FAILED',
      err.message,
      err.status || 500,
      true,
    );
  }
});

/**
 * GET /access/cleanup/suggestions
 * Drive-style seat cleanup ranking (rule-based; optional ?ai=1 for Gemini rationale).
 */
router.get('/cleanup/suggestions', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL required', 503);
  }
  const environment = normalizeEnvironment(req.query.environment || 'production');
  try {
    const payload = await buildCleanupSuggestions({
      environment,
      applicationId: req.query.applicationId || req.query.application_id || '',
      applicationName: req.query.applicationName || req.query.application_name || '',
      withAi: String(req.query.ai || '') === '1',
      limit: req.query.limit,
    });
    return ok(res, req.correlationId, payload);
  } catch (err) {
    return fail(res, req.correlationId, err.code || 'ACCESS_CLEANUP_FAILED', err.message, err.status || 500, true);
  }
});

/**
 * POST /access/mutations/deactivate
 * Body: { environment, user_id, confirm: true }
 */
router.post('/mutations/deactivate', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (body.confirm !== true) {
    return fail(res, req.correlationId, 'CONFIRM_REQUIRED', 'Set confirm:true to deactivate a Kissflow user', 400);
  }
  const environment = normalizeEnvironment(body.environment || 'production');
  const userId = String(body.user_id || body.userId || '').trim();
  if (!userId) {
    return fail(res, req.correlationId, 'VALIDATION_FAILED', 'user_id is required', 400);
  }
  try {
    const result = await deactivateKissflowUser({
      environment,
      userId,
      actor: session.email || session.username || session.sub || 'admin',
    });
    return ok(res, req.correlationId, result);
  } catch (err) {
    return fail(res, req.correlationId, err.code || 'ACCESS_DEACTIVATE_FAILED', err.message, err.status || 500, true);
  }
});

/**
 * POST /access/mutations/create-group
 * Body: { environment, name, confirm: true }
 */
router.post('/mutations/create-group', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (body.confirm !== true) {
    return fail(res, req.correlationId, 'CONFIRM_REQUIRED', 'Set confirm:true to create a Kissflow group', 400);
  }
  const environment = normalizeEnvironment(body.environment || 'production');
  const name = String(body.name || '').trim();
  if (!name) {
    return fail(res, req.correlationId, 'VALIDATION_FAILED', 'name is required', 400);
  }
  try {
    const result = await createKissflowGroup({
      environment,
      name,
      actor: session.email || session.username || session.sub || 'admin',
    });
    return ok(res, req.correlationId, result);
  } catch (err) {
    return fail(res, req.correlationId, err.code || 'ACCESS_CREATE_GROUP_FAILED', err.message, err.status || 500, true);
  }
});

/**
 * POST /access/mutations/add-members
 * Body: { environment, group_id, user_ids: [], confirm: true }
 */
router.post('/mutations/add-members', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (body.confirm !== true) {
    return fail(res, req.correlationId, 'CONFIRM_REQUIRED', 'Set confirm:true to add group members', 400);
  }
  const environment = normalizeEnvironment(body.environment || 'production');
  const groupId = String(body.group_id || body.groupId || '').trim();
  const userIds = body.user_ids || body.userIds || [];
  try {
    const result = await addGroupMembers({
      environment,
      groupId,
      userIds,
      actor: session.email || session.username || session.sub || 'admin',
    });
    return ok(res, req.correlationId, result);
  } catch (err) {
    return fail(res, req.correlationId, err.code || 'ACCESS_ADD_MEMBERS_FAILED', err.message, err.status || 500, true);
  }
});

/**
 * POST /access/mutations/remove-member
 * Body: { environment, group_id, user_id, confirm: true }
 */
router.post('/mutations/remove-member', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (body.confirm !== true) {
    return fail(res, req.correlationId, 'CONFIRM_REQUIRED', 'Set confirm:true to remove a group member', 400);
  }
  const environment = normalizeEnvironment(body.environment || 'production');
  const groupId = String(body.group_id || body.groupId || '').trim();
  const userId = String(body.user_id || body.userId || '').trim();
  try {
    const result = await removeGroupMember({
      environment,
      groupId,
      userId,
      actor: session.email || session.username || session.sub || 'admin',
    });
    return ok(res, req.correlationId, result);
  } catch (err) {
    return fail(res, req.correlationId, err.code || 'ACCESS_REMOVE_MEMBER_FAILED', err.message, err.status || 500, true);
  }
});

module.exports = router;
