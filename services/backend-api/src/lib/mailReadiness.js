'use strict';

const { getPool } = require('./db');

const NO_DATA_REASON =
  'No data available 10 minutes before send — mail suppressed';

let gateTableReady = false;

/**
 * Ensure mail_send_gate exists in the live PostgreSQL engagement_reporting schema.
 * No separate SQL migration file — created on first use (same pattern as comment_mail_directory).
 */
async function ensureMailSendGateTable(client = getPool()) {
  if (gateTableReady) return;
  await client.query(`
    CREATE TABLE IF NOT EXISTS engagement_reporting.mail_send_gate (
      report_schedule_id   uuid NOT NULL
        REFERENCES engagement_reporting.report_schedule (report_schedule_id) ON DELETE CASCADE,
      day                  date NOT NULL,
      environment          text NOT NULL DEFAULT 'production',
      allow_send           boolean NOT NULL,
      reason               text,
      mirror_item_count    integer NOT NULL DEFAULT 0,
      snapshot_item_count  integer NOT NULL DEFAULT 0,
      checked_at           timestamptz NOT NULL DEFAULT now(),
      report_run_id        text,
      PRIMARY KEY (report_schedule_id, day, environment)
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS mail_send_gate_day_idx
      ON engagement_reporting.mail_send_gate (day DESC, allow_send)
  `);
  gateTableReady = true;
}

function todayIstDateString() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function loadScheduleContext(pool, scheduleId) {
  const { rows } = await pool.query(
    `SELECT
       rs.report_schedule_id::text AS id,
       rs.report_definition_version_id::text AS report_definition_version_id,
       rd.name AS definition_name,
       rdv.config->>'application_id' AS application_id,
       rdv.config->>'process_id' AS process_id,
       rdv.config->>'entity_filter' AS entity_filter,
       rdv.config->>'website_filter' AS website_filter
     FROM engagement_reporting.report_schedule rs
     JOIN engagement_reporting.report_definition_version rdv
       ON rdv.report_definition_version_id = rs.report_definition_version_id
     JOIN engagement_reporting.report_definition rd
       ON rd.report_definition_id = rdv.report_definition_id
     WHERE rs.report_schedule_id = $1::uuid
     LIMIT 1`,
    [scheduleId],
  );
  return rows[0] || null;
}

async function countMirrorItems(pool, environment, applicationId, processId) {
  try {
    const params = [environment, applicationId];
    let processFilter = '';
    if (processId) {
      params.push(processId);
      processFilter = `AND process_id = $${params.length}`;
    }
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n
       FROM kissflow_mirror.item
       WHERE environment = $1
         AND application_id = $2
         AND is_deleted = false
         ${processFilter}`,
      params,
    );
    return Number(rows[0]?.n || 0);
  } catch (err) {
    if (err.code === '42P01') return 0;
    throw err;
  }
}

async function countSnapshotItems(pool, environment, applicationId, processId) {
  const params = [environment, applicationId];
  let processFilter = '';
  if (processId) {
    params.push(processId);
    processFilter = `AND sr.process_id = $${params.length}`;
  }
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(sr.item_record_count), 0)::int AS n
     FROM engagement_reporting.snapshot_run sr
     WHERE sr.environment = $1
       AND sr.application_id = $2
       AND sr.status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
       AND (sr.load_completed_at AT TIME ZONE 'Asia/Kolkata')::date
           >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date - 2
       ${processFilter}`,
    params,
  );
  return Number(rows[0]?.n || 0);
}

async function ensureSkipSnapshot(pool, environment, applicationId, processId, day) {
  const snapshotRunId = `mail-gate-skip-${applicationId}-${day}`.slice(0, 120);
  await pool.query(
    `INSERT INTO engagement_reporting.snapshot_run (
       snapshot_run_id,
       source_system,
       environment,
       application_id,
       process_id,
       extraction_started_at,
       extraction_completed_at,
       load_started_at,
       load_completed_at,
       status,
       user_record_count,
       role_record_count,
       item_record_count,
       assignment_record_count,
       unresolved_role_count,
       source_manifest
     ) VALUES (
       $1, 'MAIL_GATE', $2, $3, $4,
       now(), now(), now(), now(),
       'COMPLETED', 0, 0, 0, 0, 0,
       jsonb_build_object('kind', 'mail_send_gate_skip', 'day', $5::text)
     )
     ON CONFLICT (snapshot_run_id) DO NOTHING`,
    [snapshotRunId, environment, applicationId, processId || applicationId, day],
  );
  return snapshotRunId;
}

async function recordSkipReportRun(pool, {
  scheduleId,
  environment,
  applicationId,
  processId,
  definitionVersionId,
  day,
  reason,
}) {
  const reportRunId = `mail-skip-${scheduleId}-${day}`.slice(0, 120);
  const snapshotRunId = await ensureSkipSnapshot(
    pool,
    environment,
    applicationId,
    processId,
    day,
  );
  const idempotencyKey = `mail-gate-skip:${scheduleId}:${day}`;

  await pool.query(
    `INSERT INTO engagement_reporting.report_run (
       report_run_id,
       snapshot_run_id,
       environment,
       application_id,
       process_id,
       scheduled_at,
       started_at,
       completed_at,
       status,
       error_message,
       idempotency_key,
       report_definition_version_id
     ) VALUES (
       $1, $2, $3, $4, $5,
       now(), now(), now(),
       'FAILED', $6, $7,
       $8::uuid
     )
     ON CONFLICT (report_run_id) DO UPDATE SET
       status = 'FAILED',
       error_message = EXCLUDED.error_message,
       completed_at = now(),
       report_definition_version_id = COALESCE(
         EXCLUDED.report_definition_version_id,
         engagement_reporting.report_run.report_definition_version_id
       )`,
    [
      reportRunId,
      snapshotRunId,
      environment,
      applicationId,
      processId || applicationId,
      reason,
      idempotencyKey,
      definitionVersionId || null,
    ],
  );

  return reportRunId;
}

/**
 * T-10m readiness check: if mirror/snapshot has no usable data, block send for the day
 * and record a FAILED report_run with a clear reason for Cron Control.
 */
async function evaluateMailReadiness({
  scheduleId,
  environment = 'production',
  day = todayIstDateString(),
  forceAllow = false,
}) {
  const pool = getPool();
  await ensureMailSendGateTable(pool);
  const schedule = await loadScheduleContext(pool, scheduleId);
  if (!schedule) {
    const err = new Error(`Schedule not found: ${scheduleId}`);
    err.code = 'SCHEDULE_NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const applicationId = String(schedule.application_id || '').trim();
  const processId = String(schedule.process_id || '').trim() || null;
  if (!applicationId) {
    const err = new Error('Schedule has no application_id');
    err.code = 'APPLICATION_ID_REQUIRED';
    err.status = 400;
    throw err;
  }

  const mirrorCount = await countMirrorItems(pool, environment, applicationId, processId);
  const snapshotCount = await countSnapshotItems(pool, environment, applicationId, processId);
  const hasData = forceAllow || mirrorCount > 0 || snapshotCount > 0;
  const reason = hasData
    ? null
    : NO_DATA_REASON;

  let reportRunId = null;
  if (!hasData) {
    reportRunId = await recordSkipReportRun(pool, {
      scheduleId,
      environment,
      applicationId,
      processId,
      definitionVersionId: schedule.report_definition_version_id,
      day,
      reason,
    });
  }

  await pool.query(
    `INSERT INTO engagement_reporting.mail_send_gate (
       report_schedule_id,
       day,
       environment,
       allow_send,
       reason,
       mirror_item_count,
       snapshot_item_count,
       checked_at,
       report_run_id
     ) VALUES (
       $1::uuid, $2::date, $3, $4, $5, $6, $7, now(), $8
     )
     ON CONFLICT (report_schedule_id, day, environment) DO UPDATE SET
       allow_send = EXCLUDED.allow_send,
       reason = EXCLUDED.reason,
       mirror_item_count = EXCLUDED.mirror_item_count,
       snapshot_item_count = EXCLUDED.snapshot_item_count,
       checked_at = now(),
       report_run_id = COALESCE(EXCLUDED.report_run_id, engagement_reporting.mail_send_gate.report_run_id)`,
    [
      scheduleId,
      day,
      environment,
      hasData,
      reason,
      mirrorCount,
      snapshotCount,
      reportRunId,
    ],
  );

  return {
    schedule_id: scheduleId,
    schedule_name: schedule.definition_name,
    environment,
    day,
    application_id: applicationId,
    process_id: processId,
    allow_send: hasData,
    reason,
    mirror_item_count: mirrorCount,
    snapshot_item_count: snapshotCount,
    report_run_id: reportRunId,
    suppressed: !hasData,
  };
}

async function getMailGate(pool, scheduleId, environment, day) {
  try {
    await ensureMailSendGateTable(pool);
    const { rows } = await pool.query(
      `SELECT allow_send, reason, mirror_item_count, snapshot_item_count, checked_at, report_run_id
       FROM engagement_reporting.mail_send_gate
       WHERE report_schedule_id = $1::uuid
         AND environment = $2
         AND day = $3::date
       LIMIT 1`,
      [scheduleId, environment, day],
    );
    return rows[0] || null;
  } catch (err) {
    if (err.code === '42P01') return null;
    throw err;
  }
}

module.exports = {
  NO_DATA_REASON,
  todayIstDateString,
  ensureMailSendGateTable,
  evaluateMailReadiness,
  getMailGate,
  countMirrorItems,
  countSnapshotItems,
};
