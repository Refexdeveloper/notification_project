'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { getPool, isDatabaseConfigured } = require('../lib/db');
const { resolveSession } = require('../lib/session');
const { invokeScheduleRunner, dispatchScheduleRunnerAsync } = require('../lib/scheduleRunnerClient');
const { syncScheduleCloudJob } = require('../lib/cloudSchedulerSync');
const { friendlyApplicationName } = require('../lib/dashboardDisplay');
const { ensureMailSendGateTable } = require('../lib/mailReadiness');

const router = express.Router();

function normalizeEnvironment(value) {
  const lower = String(value || 'production').toLowerCase();
  if (lower === 'production' || lower === 'prod') return 'production';
  if (lower === 'development' || lower === 'dev') return 'development';
  return lower || 'production';
}

function normalizeEmailList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const email = String(raw || '')
      .trim()
      .toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function todayIstDateString() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function mapDailyStatus(runStatus) {
  const s = String(runStatus || '').toUpperCase();
  if (!s) return 'no_run';
  if (s === 'COMPLETED' || s === 'PARTIAL' || s === 'REPLAYED') return 'sent';
  if (s === 'FAILED' || s === 'CANCELLED') return 'failed_to_send';
  return 'pending';
}

function dailyStatusLabel(code) {
  if (code === 'sent') return 'sent';
  if (code === 'failed_to_send') return 'failed to send';
  if (code === 'pending') return 'pending';
  return 'no run today';
}

function csvEscape(value) {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

const LIST_QUERY = `
SELECT
  rs.report_schedule_id::text AS id,
  rs.cron_expression,
  rs.timezone,
  rs.is_active,
  rs.created_at,
  rd.name AS definition_name,
  rdv.report_definition_version_id::text AS report_definition_version_id,
  rdv.config->>'application_id' AS application_id,
  rdv.config->>'process_id' AS process_id,
  rdv.config->>'template_id' AS template_id,
  rdv.config->>'template_name' AS template_name,
  rdv.config->>'subject' AS subject,
  rdv.config->>'from_email' AS from_email,
  rdv.config->>'legacy_scheduler_id' AS legacy_scheduler_id,
  COALESCE(
    json_agg(
      DISTINCT jsonb_build_object(
        'email', rr.recipient_email,
        'type', rr.recipient_type
      )
    ) FILTER (WHERE rr.recipient_email IS NOT NULL),
    '[]'::json
  ) AS recipients,
  today_run.report_run_id AS today_run_id,
  today_run.status AS today_run_status,
  today_run.error_message AS today_error,
  today_run.scheduled_at AS today_scheduled_at,
  today_run.completed_at AS today_completed_at,
  last_run.report_run_id AS last_run_id,
  last_run.status AS last_run_status,
  last_run.error_message AS last_error,
  last_run.scheduled_at AS last_scheduled_at,
  last_run.completed_at AS last_completed_at,
  gate.allow_send AS gate_allow_send,
  gate.reason AS gate_reason,
  gate.mirror_item_count AS gate_mirror_count,
  gate.snapshot_item_count AS gate_snapshot_count,
  gate.checked_at AS gate_checked_at
FROM engagement_reporting.report_schedule rs
JOIN engagement_reporting.report_definition_version rdv
  ON rdv.report_definition_version_id = rs.report_definition_version_id
JOIN engagement_reporting.report_definition rd
  ON rd.report_definition_id = rdv.report_definition_id
JOIN engagement_reporting.account a
  ON a.account_id = rd.account_id
LEFT JOIN engagement_reporting.report_recipient rr
  ON rr.report_schedule_id = rs.report_schedule_id
LEFT JOIN engagement_reporting.mail_send_gate gate
  ON gate.report_schedule_id = rs.report_schedule_id
 AND gate.environment = $1
 AND gate.day = $2::date
LEFT JOIN LATERAL (
  SELECT
    rrun.report_run_id,
    rrun.status,
    rrun.error_message,
    rrun.scheduled_at,
    rrun.completed_at
  FROM engagement_reporting.report_run rrun
  WHERE rrun.environment = $1
    AND (
      (
        rrun.report_definition_version_id IS NOT NULL
        AND rrun.report_definition_version_id = rs.report_definition_version_id
      )
      OR (
        rrun.report_definition_version_id IS NULL
        AND rrun.application_id = COALESCE(rdv.config->>'application_id', '')
      )
    )
    AND (COALESCE(rrun.completed_at, rrun.scheduled_at) AT TIME ZONE 'Asia/Kolkata')::date = $2::date
  ORDER BY COALESCE(rrun.completed_at, rrun.scheduled_at) DESC NULLS LAST
  LIMIT 1
) today_run ON TRUE
LEFT JOIN LATERAL (
  SELECT
    rrun.report_run_id,
    rrun.status,
    rrun.error_message,
    rrun.scheduled_at,
    rrun.completed_at
  FROM engagement_reporting.report_run rrun
  WHERE rrun.environment = $1
    AND (
      (
        rrun.report_definition_version_id IS NOT NULL
        AND rrun.report_definition_version_id = rs.report_definition_version_id
      )
      OR (
        rrun.report_definition_version_id IS NULL
        AND rrun.application_id = COALESCE(rdv.config->>'application_id', '')
      )
    )
  ORDER BY COALESCE(rrun.completed_at, rrun.scheduled_at) DESC NULLS LAST
  LIMIT 1
) last_run ON TRUE
WHERE a.environment = $1
GROUP BY
  rs.report_schedule_id,
  rs.cron_expression,
  rs.timezone,
  rs.is_active,
  rs.created_at,
  rd.name,
  rdv.report_definition_version_id,
  rdv.config,
  today_run.report_run_id,
  today_run.status,
  today_run.error_message,
  today_run.scheduled_at,
  today_run.completed_at,
  last_run.report_run_id,
  last_run.status,
  last_run.error_message,
  last_run.scheduled_at,
  last_run.completed_at,
  gate.allow_send,
  gate.reason,
  gate.mirror_item_count,
  gate.snapshot_item_count,
  gate.checked_at
ORDER BY rd.name ASC, rs.created_at DESC
`;

const SCHEDULE_BY_ID_QUERY = `
SELECT
  rs.report_schedule_id::text AS id,
  rs.cron_expression,
  rs.timezone,
  rs.is_active,
  rs.created_at,
  rd.name AS definition_name,
  rdv.report_definition_version_id::text AS report_definition_version_id,
  rdv.config->>'application_id' AS application_id,
  rdv.config->>'process_id' AS process_id,
  rdv.config->>'template_id' AS template_id,
  rdv.config->>'template_name' AS template_name,
  rdv.config->>'subject' AS subject,
  rdv.config->>'from_email' AS from_email,
  rdv.config->>'legacy_scheduler_id' AS legacy_scheduler_id,
  COALESCE(
    json_agg(
      DISTINCT jsonb_build_object(
        'email', rr.recipient_email,
        'type', rr.recipient_type
      )
    ) FILTER (WHERE rr.recipient_email IS NOT NULL),
    '[]'::json
  ) AS recipients
FROM engagement_reporting.report_schedule rs
JOIN engagement_reporting.report_definition_version rdv
  ON rdv.report_definition_version_id = rs.report_definition_version_id
JOIN engagement_reporting.report_definition rd
  ON rd.report_definition_id = rdv.report_definition_id
JOIN engagement_reporting.account a
  ON a.account_id = rd.account_id
LEFT JOIN engagement_reporting.report_recipient rr
  ON rr.report_schedule_id = rs.report_schedule_id
WHERE a.environment = $1
  AND rs.report_schedule_id = $2::uuid
GROUP BY
  rs.report_schedule_id,
  rs.cron_expression,
  rs.timezone,
  rs.is_active,
  rs.created_at,
  rd.name,
  rdv.report_definition_version_id,
  rdv.config
`;

function mapCronRow(row, day) {
  const recipients = Array.isArray(row.recipients) ? row.recipients : [];
  const toEmails = recipients.filter((r) => r.type === 'TO').map((r) => String(r.email));
  const ccEmails = recipients.filter((r) => r.type === 'CC').map((r) => String(r.email));
  const bccEmails = recipients.filter((r) => r.type === 'BCC').map((r) => String(r.email));
  let dailyCode = mapDailyStatus(row.today_run_status);
  const gateBlocked = row.gate_allow_send === false;
  if (gateBlocked && dailyCode !== 'sent') {
    dailyCode = 'failed_to_send';
  }
  const failureReason =
    row.today_error
    || (gateBlocked ? row.gate_reason : null)
    || row.last_error
    || null;
  const applicationId = row.application_id || '';

  return {
    id: row.id,
    name: row.definition_name || row.template_name || 'Schedule',
    application_id: applicationId,
    application_name: friendlyApplicationName(applicationId, applicationId),
    process_id: row.process_id || null,
    template_id: row.template_id || null,
    template_name: row.template_name || null,
    subject: row.subject || null,
    from_email: row.from_email || null,
    cron_expression: row.cron_expression,
    timezone: row.timezone || 'Asia/Kolkata',
    is_active: Boolean(row.is_active),
    status: row.is_active ? 'active' : 'paused',
    legacy_scheduler_id: row.legacy_scheduler_id || null,
    recipients_to: toEmails,
    recipients_cc: ccEmails,
    recipients_bcc: bccEmails,
    day,
    daily_status: dailyCode,
    daily_status_label: dailyStatusLabel(dailyCode),
    failure_reason: failureReason,
    mail_gate: row.gate_allow_send == null
      ? null
      : {
          allow_send: Boolean(row.gate_allow_send),
          reason: row.gate_reason || null,
          mirror_item_count: Number(row.gate_mirror_count || 0),
          snapshot_item_count: Number(row.gate_snapshot_count || 0),
          checked_at: row.gate_checked_at || null,
        },
    today_run: row.today_run_id
      ? {
          report_run_id: row.today_run_id,
          status: row.today_run_status,
          error_message: row.today_error || null,
          scheduled_at: row.today_scheduled_at || null,
          completed_at: row.today_completed_at || null,
        }
      : null,
    last_run: row.last_run_id
      ? {
          report_run_id: row.last_run_id,
          status: row.last_run_status,
          error_message: row.last_error || null,
          scheduled_at: row.last_scheduled_at || null,
          completed_at: row.last_completed_at || null,
        }
      : null,
  };
}

async function requireSession(req, res) {
  try {
    const session = await resolveSession(req);
    if (!session) {
      fail(res, req.correlationId, 'UNAUTHENTICATED', 'No session context', 401);
      return null;
    }
    return session;
  } catch (err) {
    fail(res, req.correlationId, 'UNAUTHENTICATED', err.message, 401);
    return null;
  }
}

/**
 * GET /api/v1/cron-control
 * Control-panel list: schedulers + To/Cc + daily sent/failed status.
 */
router.get('/', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return ok(res, req.correlationId, {
      items: [],
      count: 0,
      day: todayIstDateString(),
      warning: 'DATABASE_NOT_CONFIGURED',
    });
  }

  const session = await requireSession(req, res);
  if (!session) return undefined;

  const environment = normalizeEnvironment(req.query.environment);
  const day = String(req.query.day || todayIstDateString()).trim() || todayIstDateString();
  const applicationId = String(req.query.application_id || '').trim();
  const statusFilter = String(req.query.daily_status || '').trim().toLowerCase();

  try {
    const pool = getPool();
    await ensureMailSendGateTable(pool);
    const { rows } = await pool.query(LIST_QUERY, [environment, day]);
    let items = rows.map((row) => mapCronRow(row, day));
    if (applicationId) {
      items = items.filter((item) => item.application_id === applicationId);
    }
    if (statusFilter && statusFilter !== 'all') {
      items = items.filter((item) => item.daily_status === statusFilter);
    }

    const summary = {
      total: items.length,
      active: items.filter((i) => i.is_active).length,
      paused: items.filter((i) => !i.is_active).length,
      sent: items.filter((i) => i.daily_status === 'sent').length,
      failed_to_send: items.filter((i) => i.daily_status === 'failed_to_send').length,
      pending: items.filter((i) => i.daily_status === 'pending').length,
      no_run: items.filter((i) => i.daily_status === 'no_run').length,
    };

    return ok(res, req.correlationId, {
      items,
      count: items.length,
      summary,
      day,
      environment,
      timezone: 'Asia/Kolkata',
    });
  } catch (err) {
    if (err.code === '42P01') {
      return ok(res, req.correlationId, {
        items: [],
        count: 0,
        day,
        warning: 'SCHEMA_NOT_MIGRATED',
      });
    }
    return fail(res, req.correlationId, 'CRON_CONTROL_LIST_FAILED', err.message, 500, true);
  }
});

/**
 * GET /api/v1/cron-control/daily-report
 * Download daily status + failure report (JSON or CSV).
 */
router.get('/daily-report', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const session = await requireSession(req, res);
  if (!session) return undefined;

  const environment = normalizeEnvironment(req.query.environment);
  const day = String(req.query.day || todayIstDateString()).trim() || todayIstDateString();
  const format = String(req.query.format || 'csv').trim().toLowerCase();
  const failuresOnly =
    req.query.failures_only === '1'
    || req.query.failures_only === 'true'
    || String(req.query.scope || '').toLowerCase() === 'failures';

  try {
    const pool = getPool();
    await ensureMailSendGateTable(pool);
    const { rows } = await pool.query(LIST_QUERY, [environment, day]);
    let items = rows.map((row) => mapCronRow(row, day));
    if (failuresOnly) {
      items = items.filter((item) => item.daily_status === 'failed_to_send');
    }

    const payload = {
      day,
      environment,
      generated_at: new Date().toISOString(),
      failures_only: failuresOnly,
      count: items.length,
      items: items.map((item) => ({
        schedule_id: item.id,
        name: item.name,
        application_id: item.application_id,
        application_name: item.application_name,
        cron_expression: item.cron_expression,
        timezone: item.timezone,
        is_active: item.is_active,
        recipients_to: item.recipients_to.join('; '),
        recipients_cc: item.recipients_cc.join('; '),
        daily_status: item.daily_status_label,
        run_status: item.today_run?.status || '',
        error_message:
          item.failure_reason
          || item.today_run?.error_message
          || item.last_run?.error_message
          || '',
        completed_at: item.today_run?.completed_at || '',
        report_run_id: item.today_run?.report_run_id || '',
      })),
    };

    if (format === 'json') {
      return ok(res, req.correlationId, payload);
    }

    const header = [
      'day',
      'schedule_id',
      'name',
      'application_id',
      'application_name',
      'cron_expression',
      'timezone',
      'is_active',
      'recipients_to',
      'recipients_cc',
      'daily_status',
      'run_status',
      'error_message',
      'completed_at',
      'report_run_id',
    ];
    const lines = [header.join(',')];
    for (const row of payload.items) {
      lines.push(
        [
          day,
          row.schedule_id,
          row.name,
          row.application_id,
          row.application_name,
          row.cron_expression,
          row.timezone,
          row.is_active,
          row.recipients_to,
          row.recipients_cc,
          row.daily_status,
          row.run_status,
          row.error_message,
          row.completed_at,
          row.report_run_id,
        ]
          .map(csvEscape)
          .join(','),
      );
    }

    const filename = failuresOnly
      ? `cron-failures-${day}.csv`
      : `cron-daily-status-${day}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(lines.join('\n'));
  } catch (err) {
    return fail(res, req.correlationId, 'CRON_DAILY_REPORT_FAILED', err.message, 500, true);
  }
});

/**
 * POST /api/v1/cron-control/sync-cloud
 * Reconcile all Cloud Scheduler jobs from PostgreSQL schedules.
 * Must be registered before /:scheduleId routes.
 */
router.post('/sync-cloud', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const session = await requireSession(req, res);
  if (!session) return undefined;

  const environment = normalizeEnvironment(req.query.environment || req.body?.environment);

  try {
    const { rows } = await getPool().query(
      `SELECT
         rs.report_schedule_id::text AS id,
         rs.cron_expression,
         rs.timezone,
         rs.is_active,
         rdv.config->>'legacy_scheduler_id' AS legacy_scheduler_id
       FROM engagement_reporting.report_schedule rs
       JOIN engagement_reporting.report_definition_version rdv
         ON rdv.report_definition_version_id = rs.report_definition_version_id
       JOIN engagement_reporting.report_definition rd
         ON rd.report_definition_id = rdv.report_definition_id
       JOIN engagement_reporting.account a
         ON a.account_id = rd.account_id
       WHERE a.environment = $1
       ORDER BY rs.created_at ASC`,
      [environment],
    );

    const results = [];
    for (const row of rows) {
      try {
        const sync = await syncScheduleCloudJob(row);
        results.push({ schedule_id: row.id, ...sync });
      } catch (err) {
        results.push({ schedule_id: row.id, ok: false, error: err.message });
      }
    }

    return ok(res, req.correlationId, {
      environment,
      synced: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    });
  } catch (err) {
    return fail(res, req.correlationId, 'CRON_SYNC_FAILED', err.message, 500, true);
  }
});

/**
 * GET /api/v1/cron-control/:scheduleId/logs
 * Recent run / error log for one schedule.
 */
router.get('/:scheduleId/logs', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const session = await requireSession(req, res);
  if (!session) return undefined;

  const environment = normalizeEnvironment(req.query.environment);
  const scheduleId = String(req.params.scheduleId || '').trim();
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);

  try {
    const owned = await getPool().query(SCHEDULE_BY_ID_QUERY, [environment, scheduleId]);
    if (!owned.rows.length) {
      return fail(res, req.correlationId, 'SCHEDULE_NOT_FOUND', 'Schedule not found', 404);
    }
    const schedule = owned.rows[0];
    const versionId = schedule.report_definition_version_id;
    const applicationId = schedule.application_id || '';

    const { rows } = await getPool().query(
      `SELECT
         report_run_id,
         status,
         error_message,
         scheduled_at,
         started_at,
         completed_at,
         application_id,
         process_id
       FROM engagement_reporting.report_run
       WHERE environment = $1
         AND (
           ($2::uuid IS NOT NULL AND report_definition_version_id = $2::uuid)
           OR ($3::text <> '' AND application_id = $3::text)
         )
       ORDER BY COALESCE(completed_at, scheduled_at) DESC NULLS LAST
       LIMIT $4`,
      [environment, versionId || null, applicationId, limit],
    );

    return ok(res, req.correlationId, {
      schedule_id: scheduleId,
      name: schedule.definition_name,
      environment,
      items: rows.map((row) => ({
        report_run_id: row.report_run_id,
        status: row.status,
        daily_status: mapDailyStatus(row.status),
        daily_status_label: dailyStatusLabel(mapDailyStatus(row.status)),
        error_message: row.error_message || null,
        scheduled_at: row.scheduled_at,
        started_at: row.started_at,
        completed_at: row.completed_at,
        application_id: row.application_id,
        process_id: row.process_id,
      })),
    });
  } catch (err) {
    return fail(res, req.correlationId, 'CRON_LOGS_FAILED', err.message, 500, true);
  }
});

/**
 * PATCH /api/v1/cron-control/:scheduleId
 * Pause/resume cron and update To / Cc / Bcc lists.
 */
router.patch('/:scheduleId', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const session = await requireSession(req, res);
  if (!session) return undefined;

  const environment = normalizeEnvironment(req.query.environment || req.body?.environment);
  const scheduleId = String(req.params.scheduleId || '').trim();
  const body = req.body || {};

  const hasIsActive = Object.prototype.hasOwnProperty.call(body, 'is_active');
  const hasTo = Object.prototype.hasOwnProperty.call(body, 'recipients_to');
  const hasCc = Object.prototype.hasOwnProperty.call(body, 'recipients_cc');
  const hasBcc = Object.prototype.hasOwnProperty.call(body, 'recipients_bcc');

  if (!hasIsActive && !hasTo && !hasCc && !hasBcc) {
    return fail(
      res,
      req.correlationId,
      'NO_FIELDS',
      'Provide is_active and/or recipients_to / recipients_cc / recipients_bcc',
      400,
    );
  }

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query(SCHEDULE_BY_ID_QUERY, [environment, scheduleId]);
    if (!owned.rows.length) {
      await client.query('ROLLBACK');
      return fail(res, req.correlationId, 'SCHEDULE_NOT_FOUND', 'Schedule not found', 404);
    }
    const current = owned.rows[0];
    const currentRecipients = Array.isArray(current.recipients) ? current.recipients : [];
    const currentTo = currentRecipients.filter((r) => r.type === 'TO').map((r) => String(r.email));
    const currentCc = currentRecipients.filter((r) => r.type === 'CC').map((r) => String(r.email));
    const currentBcc = currentRecipients.filter((r) => r.type === 'BCC').map((r) => String(r.email));

    const nextTo = hasTo ? normalizeEmailList(body.recipients_to) : currentTo;
    const nextCc = hasCc ? normalizeEmailList(body.recipients_cc) : currentCc;
    const nextBcc = hasBcc ? normalizeEmailList(body.recipients_bcc) : currentBcc;
    const nextActive = hasIsActive ? Boolean(body.is_active) : Boolean(current.is_active);

    if (nextActive && nextTo.length === 0) {
      await client.query('ROLLBACK');
      return fail(
        res,
        req.correlationId,
        'RECIPIENTS_REQUIRED',
        'Add at least one To recipient before activating the schedule',
        400,
      );
    }

    if (hasIsActive) {
      await client.query(
        'UPDATE engagement_reporting.report_schedule SET is_active = $2 WHERE report_schedule_id = $1::uuid',
        [scheduleId, nextActive],
      );
    }

    if (hasTo || hasCc || hasBcc) {
      await client.query(
        `DELETE FROM engagement_reporting.report_recipient
         WHERE report_schedule_id = $1::uuid`,
        [scheduleId],
      );
      for (const email of nextTo) {
        await client.query(
          `INSERT INTO engagement_reporting.report_recipient
             (report_schedule_id, recipient_email, recipient_type)
           VALUES ($1::uuid, $2, 'TO')
           ON CONFLICT DO NOTHING`,
          [scheduleId, email],
        );
      }
      for (const email of nextCc) {
        await client.query(
          `INSERT INTO engagement_reporting.report_recipient
             (report_schedule_id, recipient_email, recipient_type)
           VALUES ($1::uuid, $2, 'CC')
           ON CONFLICT DO NOTHING`,
          [scheduleId, email],
        );
      }
      for (const email of nextBcc) {
        await client.query(
          `INSERT INTO engagement_reporting.report_recipient
             (report_schedule_id, recipient_email, recipient_type)
           VALUES ($1::uuid, $2, 'BCC')
           ON CONFLICT DO NOTHING`,
          [scheduleId, email],
        );
      }
    }

    await client.query('COMMIT');

    const refreshed = await getPool().query(SCHEDULE_BY_ID_QUERY, [environment, scheduleId]);
    const row = refreshed.rows[0];
    let cloudScheduler = null;
    try {
      cloudScheduler = await syncScheduleCloudJob(row);
    } catch (syncErr) {
      cloudScheduler = { ok: false, error: syncErr.message };
    }

    const mapped = mapCronRow(
      {
        ...row,
        today_run_id: null,
        today_run_status: null,
        today_error: null,
        today_scheduled_at: null,
        today_completed_at: null,
        last_run_id: null,
        last_run_status: null,
        last_error: null,
        last_scheduled_at: null,
        last_completed_at: null,
      },
      todayIstDateString(),
    );

    return ok(res, req.correlationId, {
      item: mapped,
      cloud_scheduler: cloudScheduler,
      environment,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    return fail(res, req.correlationId, 'CRON_CONTROL_UPDATE_FAILED', err.message, 500, true);
  } finally {
    client.release();
  }
});

/**
 * POST /api/v1/cron-control/:scheduleId/run
 * Run scheduler now (live recipients) or optional test_recipient.
 */
router.post('/:scheduleId/run', async (req, res) => {
  if (!isDatabaseConfigured()) {
    return fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  }

  const session = await requireSession(req, res);
  if (!session) return undefined;

  const environment = normalizeEnvironment(req.query.environment || req.body?.environment);
  const scheduleId = String(req.params.scheduleId || '').trim();
  const body = req.body || {};
  const testRecipient = String(body.test_recipient || req.query.test_recipient || '')
    .trim()
    .toLowerCase();
  const asyncMode =
    body.async === true
    || String(req.query.async || '') === 'true'
    || String(req.query.async || '') === '1';

  try {
    const owned = await getPool().query(SCHEDULE_BY_ID_QUERY, [environment, scheduleId]);
    if (!owned.rows.length) {
      return fail(res, req.correlationId, 'SCHEDULE_NOT_FOUND', 'Schedule not found', 404);
    }
    const row = owned.rows[0];
    if (!row.from_email) {
      return fail(
        res,
        req.correlationId,
        'FROM_EMAIL_REQUIRED',
        'Set From email on this schedule before running',
        400,
      );
    }

    const runnerOpts = {};
    if (testRecipient) runnerOpts.testRecipient = testRecipient;

    if (asyncMode) {
      dispatchScheduleRunnerAsync(scheduleId, runnerOpts);
      return ok(
        res,
        req.correlationId,
        {
          schedule_id: scheduleId,
          dispatched: true,
          async: true,
          mode: testRecipient ? 'test' : 'live',
          test_recipient: testRecipient || null,
          status: 'queued',
          message: testRecipient
            ? `Test run queued for ${testRecipient}`
            : 'Live cron run queued for schedule recipients',
        },
        202,
      );
    }

    const runnerResult = await invokeScheduleRunner(scheduleId, runnerOpts);
    if (!runnerResult.ok) {
      const excerpt = (runnerResult.body || '').slice(-4000);
      return fail(
        res,
        req.correlationId,
        'CRON_RUN_FAILED',
        excerpt || `Schedule runner returned HTTP ${runnerResult.status}`,
        runnerResult.status >= 400 && runnerResult.status < 600 ? runnerResult.status : 502,
        true,
      );
    }

    return ok(res, req.correlationId, {
      schedule_id: scheduleId,
      dispatched: true,
      mode: testRecipient ? 'test' : 'live',
      test_recipient: testRecipient || null,
      status: 'delivered',
      log_excerpt: (runnerResult.body || '').slice(0, 2000),
      message: testRecipient
        ? `Test send completed for ${testRecipient}`
        : 'Live cron run completed for schedule recipients',
    });
  } catch (err) {
    if (err.code === 'SCHEDULE_RUNNER_NOT_CONFIGURED') {
      return fail(res, req.correlationId, err.code, err.message, 503);
    }
    return fail(res, req.correlationId, 'CRON_RUN_FAILED', err.message, 500, true);
  }
});

module.exports = router;
