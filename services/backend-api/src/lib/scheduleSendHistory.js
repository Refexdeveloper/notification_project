'use strict';

const UUID_PREFIX = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-/i;

function scheduleIdFromIdempotency(key) {
  const match = String(key || '').match(UUID_PREFIX);
  return match ? match[1].toLowerCase() : null;
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function uniqueEmails(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const email = normalizeEmail(raw);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function mapRunStatus(status) {
  const upper = String(status || '').toUpperCase();
  if (upper === 'COMPLETED' || upper === 'REPLAYED') return 'delivered';
  if (upper === 'FAILED' || upper === 'CANCELLED') return 'failed';
  if (upper === 'SKIPPED') return 'skipped';
  if (upper === 'PARTIAL') return 'partial';
  if (upper === 'IN_PROGRESS' || upper === 'PENDING' || upper === 'RETRY_PENDING') return 'pending';
  return 'pending';
}

function failureReason(run, deliveries) {
  const status = mapRunStatus(run.status);
  const failedDeliveries = (deliveries || []).filter(
    (row) => String(row.delivery_status || '').toUpperCase() === 'FAILED',
  );
  if (status === 'skipped') {
    return String(run.error_message || '').trim() || 'Skipped: total count is 0';
  }
  if (status !== 'failed' && status !== 'partial' && failedDeliveries.length === 0) {
    return null;
  }
  const runError = String(run.error_message || '').trim();
  if (runError) return runError;
  const deliveryError = failedDeliveries
    .map((row) => String(row.error_message || '').trim())
    .find(Boolean);
  if (deliveryError) return deliveryError;
  if (failedDeliveries.length) {
    return `SMTP delivery failed for ${failedDeliveries.length} recipient${
      failedDeliveries.length === 1 ? '' : 's'
    }.`;
  }
  return 'The scheduled send failed. No detailed error was stored for this run.';
}

function emailsMatchSchedule(deliveryEmails, scheduleEmails) {
  const wanted = new Set(uniqueEmails(scheduleEmails));
  if (!wanted.size) return false;
  return uniqueEmails(deliveryEmails).some((email) => wanted.has(email));
}

/**
 * A run belongs to this schedule when:
 * 1. idempotency_key is `${scheduleId}-...` (normal scheduled / send-now path), or
 * 2. the key is missing / not another known schedule, and at least one To/Cc/Bcc
 *    address on this schedule received that run.
 */
function runBelongsToSchedule({ run, deliveries, scheduleId, scheduleEmails, knownScheduleIds }) {
  const keyed = scheduleIdFromIdempotency(run.idempotency_key);
  const wantedId = String(scheduleId || '').toLowerCase();
  if (keyed) {
    return keyed === wantedId;
  }
  const known = new Set((knownScheduleIds || []).map((id) => String(id).toLowerCase()));
  const rawKey = String(run.idempotency_key || '');
  for (const otherId of known) {
    if (otherId !== wantedId && rawKey.toLowerCase().startsWith(`${otherId}-`)) {
      return false;
    }
  }
  const deliveryEmails = (deliveries || []).map((row) => row.recipient_email);
  return emailsMatchSchedule(deliveryEmails, scheduleEmails);
}

function mapHistoryItem(run, deliveries, { recovered } = {}) {
  const status = mapRunStatus(run.status);
  const reason = failureReason(run, deliveries);
  return {
    report_run_id: run.report_run_id,
    status,
    raw_status: run.status,
    sent_at: run.completed_at || run.started_at || run.scheduled_at,
    process_id: run.process_id || null,
    snapshot_run_id: run.snapshot_run_id || null,
    error_message: run.error_message || null,
    reason,
    recovered: Boolean(recovered),
    can_resend: status === 'failed' || status === 'partial',
    recipients: (deliveries || []).map((row) => ({
      email: row.recipient_email,
      status: String(row.delivery_status || '').toLowerCase(),
      error_message: row.error_message || null,
      delivered_at: row.delivered_at || null,
    })),
  };
}

async function loadScheduleHistory(pool, {
  environment,
  applicationId,
  processId,
  scheduleId,
  scheduleEmails,
  knownScheduleIds,
  limit = 40,
}) {
  const { rows: runs } = await pool.query(
    `
    SELECT
      rr.report_run_id,
      rr.application_id,
      rr.process_id,
      rr.status,
      rr.scheduled_at,
      rr.started_at,
      rr.completed_at,
      rr.error_message,
      rr.idempotency_key,
      rr.snapshot_run_id
    FROM engagement_reporting.report_run rr
    WHERE rr.environment = $1
      AND rr.application_id = $2
      AND (
        rr.idempotency_key LIKE $3 || '-%'
        OR (
          ($4::text IS NULL OR rr.process_id = $4)
          AND (
            rr.idempotency_key IS NULL
            OR rr.idempotency_key NOT LIKE '%-%'
          )
        )
      )
    ORDER BY COALESCE(rr.completed_at, rr.started_at, rr.scheduled_at) DESC NULLS LAST
    LIMIT 200
    `,
    [environment, applicationId, scheduleId, processId || null],
  );

  if (!runs.length) return [];

  const runIds = runs.map((row) => row.report_run_id);
  const { rows: deliveries } = await pool.query(
    `
    SELECT report_run_id, recipient_email, delivery_status, attempted_at, delivered_at, error_message
    FROM engagement_reporting.report_delivery
    WHERE report_run_id = ANY($1::text[])
    ORDER BY recipient_email
    `,
    [runIds],
  );

  const byRun = new Map();
  for (const row of deliveries) {
    const list = byRun.get(row.report_run_id) || [];
    list.push(row);
    byRun.set(row.report_run_id, list);
  }

  const matched = [];
  for (const run of runs) {
    const runDeliveries = byRun.get(run.report_run_id) || [];
    if (
      !runBelongsToSchedule({
        run,
        deliveries: runDeliveries,
        scheduleId,
        scheduleEmails,
        knownScheduleIds,
      })
    ) {
      continue;
    }
    matched.push({ run, deliveries: runDeliveries });
    if (matched.length >= limit) break;
  }

  const laterSuccessIndex = matched.findIndex(
    ({ run }) => mapRunStatus(run.status) === 'delivered',
  );

  return matched.map(({ run, deliveries: runDeliveries }, index) =>
    mapHistoryItem(run, runDeliveries, {
      recovered:
        mapRunStatus(run.status) === 'failed'
        && laterSuccessIndex >= 0
        && laterSuccessIndex < index,
    }),
  );
}

function isRmcTravelSchedule(applicationId, entityFilter) {
  const app = String(applicationId || '').toLowerCase();
  const entity = String(entityFilter || '').trim().toLowerCase();
  const travel = app.includes('travel') || app === 'expense_and_travel_management_a00';
  return travel && (entity === 'ril_rmc' || entity === 'rmc' || entity.includes('ril_rmc'));
}

async function countRmcTravelSnapshotItems(pool, { environment, applicationId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '60000'");
    const { rows } = await client.query(
      `
      SELECT COUNT(*)::int AS count
      FROM engagement_reporting.item i
      WHERE i.environment = $1
        AND i.process_id IN (
          'Travel_Management_A02',
          'Expense_Management_A03',
          'Advance_Payment_Request_Process_A01'
        )
        AND i.snapshot_run_id IN (
          SELECT DISTINCT ON (process_id) snapshot_run_id
          FROM engagement_reporting.snapshot_run
          WHERE environment = $1
            AND application_id = $2
            AND process_id IN (
              'Travel_Management_A02',
              'Expense_Management_A03',
              'Advance_Payment_Request_Process_A01'
            )
          ORDER BY process_id, created_at DESC
        )
        AND (
          LOWER(TRIM(COALESCE(i.entity, ''))) = 'ril_rmc'
          OR LOWER(TRIM(COALESCE(i.source_payload->>'Entity_Code', ''))) = 'ril_rmc'
          OR LOWER(TRIM(COALESCE(i.source_payload->'Entity_Code'->>'Name', ''))) = 'ril_rmc'
        )
      `,
      [environment, applicationId],
    );
    await client.query('COMMIT');
    return Number(rows[0]?.count || 0);
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  scheduleIdFromIdempotency,
  mapRunStatus,
  failureReason,
  runBelongsToSchedule,
  mapHistoryItem,
  loadScheduleHistory,
  isRmcTravelSchedule,
  countRmcTravelSnapshotItems,
  uniqueEmails,
};
