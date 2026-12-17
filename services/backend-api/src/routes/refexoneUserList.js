'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { resolveSession } = require('../lib/session');
const { isAdminRole } = require('../lib/platformUsers');
const {
  readConfig,
  saveConfig,
  publicConfig,
  previewImport,
  runImport,
  listRuns,
} = require('../lib/refexoneUserList');

const router = express.Router();

function cronAuthorized(req) {
  const expected = String(
    process.env.REFEXONE_USERLIST_SYNC_TOKEN || process.env.INCREMENTAL_SYNC_TOKEN || '',
  ).trim();
  const header = String(req.get('x-sync-token') || req.query.token || '').trim();
  return Boolean(expected) && header === expected;
}

async function requireAdmin(req, res) {
  const session = await resolveSession(req);
  if (!session) {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in required', 401);
    return null;
  }
  if (process.env.NODE_ENV === 'production' && session.source === 'dev_stub') {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in with an Admin account', 401);
    return null;
  }
  if (!isAdminRole(session.role)) {
    fail(res, req.correlationId, 'FORBIDDEN', 'Only Admin users can import the RefexOne user list', 403);
    return null;
  }
  return session;
}

router.get('/status', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  try {
    const config = publicConfig(await readConfig());
    const runs = await listRuns(15);
    return ok(res, req.correlationId, { config, runs });
  } catch (err) {
    return fail(res, req.correlationId, err.code || 'USERLIST_STATUS_FAILED', err.message, 500, true);
  }
});

router.put('/config', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  try {
    const saved = await saveConfig(req.body || {}, session.email || session.id);
    return ok(res, req.correlationId, { config: saved });
  } catch (err) {
    const code = err.code === 'DATABASE_NOT_CONFIGURED' ? 503 : 500;
    return fail(res, req.correlationId, err.code || 'USERLIST_SAVE_FAILED', err.message, code, code === 503);
  }
});

router.post('/preview', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  try {
    const preview = await previewImport();
    return ok(res, req.correlationId, preview);
  } catch (err) {
    const status = err.code === 'USER_MASTER_TOKEN_MISSING' ? 400 : err.status && err.status < 500 ? err.status : 502;
    return fail(res, req.correlationId, err.code || 'USERLIST_PREVIEW_FAILED', err.message, status, true);
  }
});

router.post('/run', async (req, res) => {
  const cron = cronAuthorized(req);
  if (!cron) {
    if (!(await requireAdmin(req, res))) return;
  }
  try {
    const result = await runImport({ triggerSource: cron ? 'daily' : 'manual' });
    return ok(res, req.correlationId, result);
  } catch (err) {
    const status = err.code === 'USER_MASTER_TOKEN_MISSING' ? 400 : 502;
    return fail(res, req.correlationId, err.code || 'USERLIST_RUN_FAILED', err.message, status, true);
  }
});

module.exports = router;
