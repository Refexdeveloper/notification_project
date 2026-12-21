'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { resolveSession } = require('../lib/session');
const { isAdminRole } = require('../lib/platformUsers');
const { isDatabaseConfigured } = require('../lib/db');
const { getMigrationStatus, runPendingMigrations } = require('../lib/schemaMigrations');

const router = express.Router();

async function requireAdmin(req, res) {
  const session = await resolveSession(req);
  if (!session) {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in required', 401);
    return null;
  }
  if (process.env.NODE_ENV === 'production' && session.source === 'dev_stub') {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in with an Admin account to run database migrations', 401);
    return null;
  }
  if (!isAdminRole(session.role)) {
    fail(res, req.correlationId, 'FORBIDDEN', 'Only Admin users can run database migrations', 403);
    return null;
  }
  return session;
}

function dbReady(res, correlationId) {
  if (isDatabaseConfigured()) return true;
  fail(res, correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  return false;
}

router.get('/migrations', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  if (!dbReady(res, req.correlationId)) return;
  try {
    const data = await getMigrationStatus();
    return ok(res, req.correlationId, data);
  } catch (err) {
    return fail(res, req.correlationId, err.code || 'MIGRATION_STATUS_FAILED', err.message, 500, true);
  }
});

router.post('/migrations/run', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  if (!dbReady(res, req.correlationId)) return;
  try {
    const result = await runPendingMigrations(session.email || session.sub || 'admin');
    const status = await getMigrationStatus();
    return ok(res, req.correlationId, { ...result, ...status });
  } catch (err) {
    return fail(
      res,
      req.correlationId,
      err.code || 'MIGRATION_RUN_FAILED',
      err.message,
      500,
      true,
    );
  }
});

module.exports = router;
