'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { getPool, isDatabaseConfigured } = require('../lib/db');
const { resolveSession } = require('../lib/session');
const { normalizeEnvironment } = require('../lib/kissflowClient');
const { runIncrementalSyncAll } = require('../lib/incrementalSync');
const { syncScheduleCloudJob, resolveLegacySchedulerId } = require('../lib/cloudSchedulerSync');
const { dispatchScheduleRunnerAsync } = require('../lib/scheduleRunnerClient');
const {
  bootstrapMirrorFromSnapshots,
  reconcileMirror,
  applyPendingQueue,
  mailPresyncIfDirty,
} = require('../lib/mirrorStore');
const { evaluateMailReadiness } = require('../lib/mailReadiness');

const router = express.Router();

const INCREMENTAL_SYNC_COOLDOWN_MS = 45 * 60 * 1000;
let incrementalSyncInFlight = null;
let incrementalSyncLastFinishedAt = 0;

function authorizeCronOrSession(req) {
  const cronToken = process.env.INCREMENTAL_SYNC_TOKEN || '';
  const headerToken = String(req.headers['x-sync-token'] || req.query.token || '').trim();
  if (cronToken && headerToken && headerToken === cronToken) {
    return { ok: true, source: 'cron_token' };
  }
  return null;
}

/**
 * POST /api/v1/ops/incremental-sync
 * Hourly job: sync in-progress + newly modified fields; refresh stale engagement caches.
 */
router.post('/incremental-sync', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const environment = normalizeEnvironment(
    req.query.environment || req.body?.environment || 'production',
  );
  const refreshEngagement = req.body?.refresh_engagement !== false;
  const force = req.body?.force === true || String(req.query.force || '') === 'true';

  if (!force && incrementalSyncInFlight) {
    return ok(res, req.correlationId, {
      skipped: true,
      reason: 'sync_in_progress',
      environment,
    });
  }
  if (
    !force
    && incrementalSyncLastFinishedAt > 0
    && Date.now() - incrementalSyncLastFinishedAt < INCREMENTAL_SYNC_COOLDOWN_MS
  ) {
    return ok(res, req.correlationId, {
      skipped: true,
      reason: 'recently_completed',
      environment,
      last_finished_at: new Date(incrementalSyncLastFinishedAt).toISOString(),
    });
  }

  try {
    incrementalSyncInFlight = runIncrementalSyncAll({ environment, refreshEngagement, force })
      .catch((err) => {
        console.error('[incremental-sync]', err.message || err);
      })
      .finally(() => {
        incrementalSyncLastFinishedAt = Date.now();
        incrementalSyncInFlight = null;
      });

    // Return immediately — sync runs in background (Cloud Scheduler / cron callers).
    res.status(202);
    return ok(res, req.correlationId, {
      accepted: true,
      environment,
      refresh_engagement: refreshEngagement,
      message: 'Incremental sync started in background',
    });
  } catch (err) {
    return fail(res, req.correlationId, 'INCREMENTAL_SYNC_FAILED', err.message, 500, true);
  }
});

/**
 * POST /api/v1/ops/sync-cloud-schedulers
 * Reconcile Cloud Scheduler jobs with active PostgreSQL report_schedule rows.
 */
router.post('/sync-cloud-schedulers', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const environment = normalizeEnvironment(
    req.query.environment || req.body?.environment || 'production',
  );
  const applicationId = String(req.query.application_id || req.body?.application_id || '').trim();

  try {
    const pool = getPool();
    const params = [environment];
    let appFilter = '';
    if (applicationId) {
      params.push(applicationId);
      appFilter = `AND rdv.config->>'application_id' = $2`;
    }

    const { rows } = await pool.query(
      `SELECT
         rs.report_schedule_id::text AS id,
         rs.cron_expression,
         rs.timezone,
         rs.is_active,
         rdv.config->>'legacy_scheduler_id' AS legacy_scheduler_id
       FROM engagement_reporting.report_schedule rs
       JOIN engagement_reporting.report_definition_version rdv
         ON rdv.report_definition_version_id = rs.report_definition_version_id
       JOIN engagement_reporting.report_definition rd ON rd.report_definition_id = rdv.report_definition_id
       JOIN engagement_reporting.account a ON a.account_id = rd.account_id
       WHERE a.environment = $1
         ${appFilter}
       ORDER BY rs.created_at`,
      params,
    );

    const results = [];
    for (const row of rows) {
      let legacyId = row.legacy_scheduler_id;
      if (!legacyId) {
        const { rows: cfgRows } = await pool.query(
          `SELECT rdv.config->>'application_id' AS application_id,
                  rdv.config->>'entity_filter' AS entity_filter
           FROM engagement_reporting.report_schedule rs
           JOIN engagement_reporting.report_definition_version rdv
             ON rdv.report_definition_version_id = rs.report_definition_version_id
           WHERE rs.report_schedule_id = $1::uuid`,
          [row.id],
        );
        const cfg = cfgRows[0] || {};
        legacyId = resolveLegacySchedulerId(cfg.application_id, cfg.entity_filter);
        if (legacyId) {
          await pool.query(
            `UPDATE engagement_reporting.report_definition_version rdv
             SET config = COALESCE(config, '{}'::jsonb) || $2::jsonb
             FROM engagement_reporting.report_schedule rs
             WHERE rs.report_definition_version_id = rdv.report_definition_version_id
               AND rs.report_schedule_id = $1::uuid`,
            [row.id, JSON.stringify({ legacy_scheduler_id: legacyId })],
          );
          row.legacy_scheduler_id = legacyId;
        }
      }

      try {
        const sync = await syncScheduleCloudJob(row);
        results.push({ schedule_id: row.id, ok: true, ...sync });
      } catch (syncErr) {
        results.push({ schedule_id: row.id, ok: false, error: syncErr.message });
      }
    }

    return ok(res, req.correlationId, {
      environment,
      application_id: applicationId || null,
      synced: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    });
  } catch (err) {
    return fail(res, req.correlationId, 'SCHEDULER_SYNC_FAILED', err.message, 500, true);
  }
});

const TRAVEL_APP_ID = 'Expense_and_Travel_Management_A00';
const TRAVEL_TEST_SCHEDULES = {
  venwind: 'd4cc8f6d-c3da-4bc2-9f9b-ca0ae159fffe',
  refex: 'c5c3cc0c-2702-4018-a9eb-10fea3bde379',
};

/**
 * POST /api/v1/ops/travel-full-test-send
 * Full-ingest test send for Venwind + Refex Travel reports (one email each).
 */
router.post('/travel-full-test-send', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const testRecipient = String(body.test_recipient || body.testRecipient || 'mohamedaasik.m@refex.co.in')
    .trim()
    .toLowerCase();
  const fullIngest = body.full_ingest !== false && body.fullIngest !== false;

  const results = [];
  for (const [entity, scheduleId] of Object.entries(TRAVEL_TEST_SCHEDULES)) {
    try {
      dispatchScheduleRunnerAsync(scheduleId, { testRecipient, fullIngest });
      results.push({
        entity,
        schedule_id: scheduleId,
        ok: true,
        async: true,
        status: 'queued',
      });
    } catch (err) {
      results.push({
        entity,
        schedule_id: scheduleId,
        ok: false,
        error: err.message,
      });
    }
  }

  return ok(res, req.correlationId, {
    application_id: TRAVEL_APP_ID,
    test_recipient: testRecipient,
    full_ingest: fullIngest,
    queued: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
    message: 'Both Travel reports queued on schedule-runner. Check inbox in 5–15 minutes.',
  }, 202);
});

/**
 * POST /api/v1/ops/travel-live-send
 * Production send for Venwind + Refex Travel schedules (To + Cc from Admin UI; no test override).
 */
router.post('/travel-live-send', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const fullIngest = body.full_ingest === true || body.fullIngest === true;
  const pool = getPool();

  const results = [];
  for (const [entity, scheduleId] of Object.entries(TRAVEL_TEST_SCHEDULES)) {
    try {
      const { rows } = await pool.query(
        `SELECT
           COALESCE(json_agg(DISTINCT rr.recipient_email) FILTER (WHERE rr.recipient_type = 'TO'), '[]'::json) AS recipients_to,
           COALESCE(json_agg(DISTINCT rr.recipient_email) FILTER (WHERE rr.recipient_type = 'CC'), '[]'::json) AS recipients_cc,
           COALESCE(json_agg(DISTINCT rr.recipient_email) FILTER (WHERE rr.recipient_type = 'BCC'), '[]'::json) AS recipients_bcc,
           MAX(rdv.config->>'from_email') AS from_email
         FROM engagement_reporting.report_schedule rs
         JOIN engagement_reporting.report_definition_version rdv
           ON rdv.report_definition_version_id = rs.report_definition_version_id
         LEFT JOIN engagement_reporting.report_recipient rr
           ON rr.report_schedule_id = rs.report_schedule_id
         WHERE rs.report_schedule_id = $1::uuid
         GROUP BY rs.report_schedule_id`,
        [scheduleId],
      );
      const sched = rows[0] || {};
      dispatchScheduleRunnerAsync(scheduleId, { fullIngest });
      results.push({
        entity,
        schedule_id: scheduleId,
        ok: true,
        async: true,
        status: 'queued',
        recipients_to: sched.recipients_to || [],
        recipients_cc: sched.recipients_cc || [],
        recipients_bcc: sched.recipients_bcc || [],
        from_email: sched.from_email || null,
      });
    } catch (err) {
      results.push({
        entity,
        schedule_id: scheduleId,
        ok: false,
        error: err.message,
      });
    }
  }

  return ok(res, req.correlationId, {
    application_id: TRAVEL_APP_ID,
    mode: 'live_schedule_recipients',
    full_ingest: fullIngest,
    queued: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
    message: 'Both Travel reports queued to schedule To/Cc recipients. Delivery in 5–15 minutes.',
  }, 202);
});

/**
 * POST /api/v1/ops/mirror-bootstrap
 * One-time / re-runnable copy of latest engagement_reporting snapshots → kissflow_mirror.
 */
router.post('/mirror-bootstrap', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }
  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const environment = normalizeEnvironment(
    req.query.environment || req.body?.environment || 'production',
  );
  const applicationId = String(req.query.application_id || req.body?.application_id || '').trim() || null;

  try {
    const result = await bootstrapMirrorFromSnapshots({ environment, applicationId });
    if (!result.ok) {
      return fail(res, req.correlationId, result.reason || 'MIRROR_BOOTSTRAP_FAILED', result.reason, 503);
    }
    return ok(res, req.correlationId, result);
  } catch (err) {
    return fail(res, req.correlationId, 'MIRROR_BOOTSTRAP_FAILED', err.message, 500, true);
  }
});

/**
 * POST /api/v1/ops/mirror-reconcile
 * Nightly / morning reconcile (00:00 and 05:30 IST) — enqueue deltas + apply.
 */
router.post('/mirror-reconcile', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }
  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const environment = normalizeEnvironment(
    req.query.environment || req.body?.environment || 'production',
  );
  const applicationId = String(req.query.application_id || req.body?.application_id || '').trim() || null;

  // Return 202 — reconcile can be large.
  res.status(202);
  ok(res, req.correlationId, {
    accepted: true,
    environment,
    application_id: applicationId,
    message: 'Mirror reconcile started in background',
  });

  setImmediate(() => {
    reconcileMirror({ environment, applicationId })
      .then((result) => console.log('[mirror-reconcile]', JSON.stringify(result)))
      .catch((err) => console.error('[mirror-reconcile]', err.message || err));
  });
});

/**
 * POST /api/v1/ops/mirror-apply-queue
 * Drain kissflow_mirror.change_queue.
 */
router.post('/mirror-apply-queue', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }
  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const environment = normalizeEnvironment(
    req.query.environment || req.body?.environment || 'production',
  );
  try {
    const result = await applyPendingQueue({ environment });
    return ok(res, req.correlationId, result);
  } catch (err) {
    return fail(res, req.correlationId, 'MIRROR_APPLY_FAILED', err.message, 500, true);
  }
});

/**
 * POST /api/v1/ops/mirror-presync
 * Mail T-2h dirty sync — skip when watermark shows no changes.
 */
router.post('/mirror-presync', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }
  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const environment = normalizeEnvironment(
    req.query.environment || req.body?.environment || 'production',
  );
  const scheduleId = String(req.query.schedule_id || req.body?.schedule_id || '').trim();
  let applicationId = String(req.query.application_id || req.body?.application_id || '').trim();
  let processId = String(req.query.process_id || req.body?.process_id || '').trim() || null;
  const force = req.body?.force === true || String(req.query.force || '') === 'true';

  try {
    if (scheduleId && !applicationId) {
      const { rows } = await getPool().query(
        `SELECT rdv.config->>'application_id' AS application_id,
                rdv.config->>'process_id' AS process_id
         FROM engagement_reporting.report_schedule rs
         JOIN engagement_reporting.report_definition_version rdv
           ON rdv.report_definition_version_id = rs.report_definition_version_id
         WHERE rs.report_schedule_id = $1::uuid
         LIMIT 1`,
        [scheduleId],
      );
      applicationId = String(rows[0]?.application_id || '').trim();
      if (!processId) processId = String(rows[0]?.process_id || '').trim() || null;
    }
    if (!applicationId) {
      return fail(res, req.correlationId, 'APPLICATION_ID_REQUIRED', 'application_id or schedule_id required', 400);
    }

    const result = await mailPresyncIfDirty({
      environment,
      applicationId,
      processId,
      force,
    });
    return ok(res, req.correlationId, {
      environment,
      application_id: applicationId,
      process_id: processId,
      schedule_id: scheduleId || null,
      ...result,
    });
  } catch (err) {
    return fail(res, req.correlationId, 'MIRROR_PRESYNC_FAILED', err.message, 500, true);
  }
});

/**
 * POST /api/v1/ops/mail-readiness
 * Mail T-10m data check — suppress send when mirror/snapshot has no items.
 * Cloud Scheduler companion job calls this before the mail cron.
 */
router.post('/mail-readiness', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }
  const cronAuth = authorizeCronOrSession(req);
  if (!cronAuth) {
    try {
      const session = await resolveSession(req);
      if (!session) {
        return fail(res, req.correlationId, 'UNAUTHENTICATED', 'Session or sync token required', 401);
      }
    } catch (err) {
      return fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    }
  }

  const environment = normalizeEnvironment(
    req.query.environment || req.body?.environment || 'production',
  );
  const scheduleId = String(req.query.schedule_id || req.body?.schedule_id || '').trim();
  const forceAllow = req.body?.force_allow === true || String(req.query.force_allow || '') === 'true';

  if (!scheduleId) {
    return fail(res, req.correlationId, 'SCHEDULE_ID_REQUIRED', 'schedule_id is required', 400);
  }

  try {
    const result = await evaluateMailReadiness({
      scheduleId,
      environment,
      forceAllow,
    });
    return ok(res, req.correlationId, result);
  } catch (err) {
    if (err.code === 'SCHEDULE_NOT_FOUND' || err.code === 'APPLICATION_ID_REQUIRED') {
      return fail(res, req.correlationId, err.code, err.message, err.status || 400);
    }
    return fail(res, req.correlationId, 'MAIL_READINESS_FAILED', err.message, 500, true);
  }
});

module.exports = router;
