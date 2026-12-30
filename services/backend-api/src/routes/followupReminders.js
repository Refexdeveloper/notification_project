'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { isDatabaseConfigured, initDatabase } = require('../lib/db');
const { resolveSession } = require('../lib/session');
const { isAdminRole } = require('../lib/platformUsers');
const { normalizeEnvironment } = require('../lib/kissflowClient');
const {
  defaultConfig,
  loadConfig,
  listConfigs,
  saveConfig,
  listFields,
  previewFollowups,
  syncRgmlLeads,
  sendMockFollowupMail,
  runConfig,
  listHistory,
} = require('../lib/followupReminders');

const router = express.Router();

async function requireSession(req, res) {
  const session = await resolveSession(req);
  if (!session) {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in required', 401);
    return null;
  }
  return session;
}

async function requireAdmin(req, res) {
  const session = await requireSession(req, res);
  if (!session) return null;
  if (!isAdminRole(session.role)) {
    fail(res, req.correlationId, 'FORBIDDEN', 'Only Admin users can manage follow-up reminders', 403);
    return null;
  }
  return session;
}

async function dbReady(res, correlationId) {
  if (!isDatabaseConfigured()) {
    fail(res, correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
    return false;
  }
  try {
    await initDatabase();
    return true;
  } catch (err) {
    fail(res, correlationId, 'DATABASE_UNAVAILABLE', err.message, 503, true);
    return false;
  }
}

router.get('/', async (req, res) => {
  if (!(await requireSession(req, res))) return;
  if (!(await dbReady(res, req.correlationId))) return;
  try {
    const items = await listConfigs();
    return ok(res, req.correlationId, { items, count: items.length });
  } catch (err) {
    if (err.code === '42P01') {
      return fail(res, req.correlationId, 'SCHEMA_NOT_MIGRATED', 'Run db/migrations/010-followup-reminders.sql', 503);
    }
    return fail(res, req.correlationId, 'FOLLOWUP_LIST_FAILED', err.message, 500, true);
  }
});

router.get('/history', async (req, res) => {
  if (!(await requireSession(req, res))) return;
  if (!(await dbReady(res, req.correlationId))) return;
  try {
    const environment = req.query.environment ? normalizeEnvironment(req.query.environment) : null;
    const items = await listHistory(environment, req.query.application_id, req.query.limit);
    return ok(res, req.correlationId, { items, count: items.length });
  } catch (err) {
    return fail(res, req.correlationId, 'FOLLOWUP_HISTORY_FAILED', err.message, 500, true);
  }
});

router.get('/:environment/:applicationId/fields', async (req, res) => {
  if (!(await requireSession(req, res))) return;
  if (!(await dbReady(res, req.correlationId))) return;
  const environment = normalizeEnvironment(req.params.environment);
  if (!environment) {
    return fail(res, req.correlationId, 'ENVIRONMENT_REQUIRED', 'environment is required', 400);
  }
  try {
    const data = await listFields(environment, req.params.applicationId, req.query.process_id);
    return ok(res, req.correlationId, data);
  } catch (err) {
    return fail(res, req.correlationId, 'FOLLOWUP_FIELDS_FAILED', err.message, 500, true);
  }
});

router.get('/:environment/:applicationId/preview', async (req, res) => {
  if (!(await requireSession(req, res))) return;
  if (!(await dbReady(res, req.correlationId))) return;
  const environment = normalizeEnvironment(req.params.environment);
  try {
    const data = await previewFollowups(environment, req.params.applicationId, {
      process_id: req.query.process_id,
      datetime_field: req.query.datetime_field,
      recipient_field: req.query.recipient_field,
      title_field: req.query.title_field,
      status_field: req.query.status_field,
      reminder_minutes: req.query.reminder_minutes,
    });
    return ok(res, req.correlationId, data);
  } catch (err) {
    return fail(res, req.correlationId, 'FOLLOWUP_PREVIEW_FAILED', err.message, 500, true);
  }
});

router.get('/:environment/:applicationId', async (req, res) => {
  if (!(await requireSession(req, res))) return;
  if (!(await dbReady(res, req.correlationId))) return;
  const environment = normalizeEnvironment(req.params.environment);
  try {
    const config = (await loadConfig(environment, req.params.applicationId))
      || defaultConfig(environment, req.params.applicationId);
    return ok(res, req.correlationId, { config });
  } catch (err) {
    return fail(res, req.correlationId, 'FOLLOWUP_LOAD_FAILED', err.message, 500, true);
  }
});

router.put('/:environment/:applicationId', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  if (!(await dbReady(res, req.correlationId))) return;
  const environment = normalizeEnvironment(req.params.environment);
  try {
    const config = await saveConfig(
      environment,
      req.params.applicationId,
      req.body || {},
      session.email,
    );
    return ok(res, req.correlationId, { config });
  } catch (err) {
    return fail(res, req.correlationId, 'FOLLOWUP_SAVE_FAILED', err.message, 500, true);
  }
});

router.post('/:environment/:applicationId/sync', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  if (!(await dbReady(res, req.correlationId))) return;
  const environment = normalizeEnvironment(req.params.environment);
  try {
    const data = await syncRgmlLeads(
      environment,
      req.params.applicationId,
      req.body?.process_id || req.query.process_id,
    );
    return ok(res, req.correlationId, data);
  } catch (err) {
    const status = err.code === 'KISSFLOW_CREDENTIALS_MISSING'
      ? 400
      : err.code === 'KISSFLOW_RATE_LIMITED' || err.status === 429
        ? 429
        : 500;
    return fail(res, req.correlationId, err.code || 'FOLLOWUP_SYNC_FAILED', err.message, status, status !== 400);
  }
});

router.post('/:environment/:applicationId/mock-mail', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  if (!(await dbReady(res, req.correlationId))) return;
  const environment = normalizeEnvironment(req.params.environment);
  const to = String(req.body?.to || req.body?.test_recipient || '').trim();
  if (!to) {
    return fail(res, req.correlationId, 'RECIPIENT_REQUIRED', 'Mock email recipient is required', 400);
  }
  try {
    const data = await sendMockFollowupMail({
      environment,
      applicationId: req.params.applicationId,
      to,
      configOverride: req.body || {},
    });
    return ok(res, req.correlationId, data);
  } catch (err) {
    return fail(res, req.correlationId, 'FOLLOWUP_MOCK_MAIL_FAILED', err.message, 500, true);
  }
});

router.post('/:environment/:applicationId/run', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  if (!(await dbReady(res, req.correlationId))) return;
  const environment = normalizeEnvironment(req.params.environment);
  try {
    const saved = await loadConfig(environment, req.params.applicationId);
    if (!saved) {
      return fail(res, req.correlationId, 'FOLLOWUP_NOT_CONFIGURED', 'Save reminder settings first', 400);
    }
    const result = await runConfig(saved, {
      kind: req.body?.kind || 'both',
      testRecipient: String(req.body?.test_recipient || '').trim(),
      force: Boolean(req.body?.force),
      trigger: 'manual',
    });
    return ok(res, req.correlationId, result);
  } catch (err) {
    return fail(res, req.correlationId, 'FOLLOWUP_RUN_FAILED', err.message, 500, true);
  }
});

module.exports = router;
