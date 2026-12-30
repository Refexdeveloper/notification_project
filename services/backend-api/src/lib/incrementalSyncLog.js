'use strict';

const STALE_IN_PROGRESS_MS = 45 * 60 * 1000;

function parseCorrelation(value) {
  const raw = String(value || '').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { note: raw };
  } catch {
    return { note: raw };
  }
}

function mapOutcome(status, { startedAt, errorMessage, evidence, staleLabel }) {
  const upper = String(status || '').toUpperCase();
  if (upper === 'COMPLETED' || upper === 'REPLAYED' || upper === 'SKIPPED_CLEAN') {
    return { outcome: 'success', reason: null };
  }
  if (upper === 'FAILED' || upper === 'CANCELLED' || upper === 'PARTIAL') {
    return {
      outcome: 'failed',
      reason:
        String(errorMessage || '').trim()
        || (upper === 'PARTIAL'
          ? 'Sync finished partial. Not every record was loaded.'
          : 'Sync failed. No detailed error was stored.'),
    };
  }
  if (upper === 'IN_PROGRESS' || upper === 'PENDING' || upper === 'RETRY_PENDING') {
    const started = startedAt ? new Date(startedAt).getTime() : 0;
    const stale = started > 0 && Date.now() - started >= STALE_IN_PROGRESS_MS;
    if (stale) {
      const stored = String(errorMessage || '').trim();
      const evidenceError = evidence && typeof evidence === 'object'
        ? String(evidence.error || evidence.error_message || '').trim()
        : '';
      const dirtyHint = evidence && typeof evidence === 'object'
        ? String(evidence.reason || '').trim()
        : '';
      const base = stored || evidenceError || staleLabel || 'Sync started but never finished.';
      const reason = dirtyHint && !base.includes(dirtyHint)
        ? `${base} Last recorded step: ${dirtyHint}.`
        : base;
      return { outcome: 'failed', reason };
    }
    return { outcome: 'running', reason: null };
  }
  return { outcome: 'running', reason: null };
}

function ingestKind(snapshotRunId) {
  const id = String(snapshotRunId || '');
  if (id.startsWith('hourly-store-')) return 'Hourly store · snapshot';
  if (id.startsWith('pm-')) return 'Schedule ingest · Project Management';
  if (id.startsWith('solar-')) return 'Schedule ingest · Solar';
  if (id.startsWith('process-')) return 'Schedule ingest';
  return 'Schedule ingest';
}

async function persistMidnightRecordSyncLog(pool, result) {
  if (!pool || !result) return { written: 0 };
  const syncedAt = new Date().toISOString();
  let written = 0;
  for (const app of result.refreshed || []) {
    const applicationId = app.application_id || '';
    const failed = Boolean(app.error);
    const skipped = Boolean(app.skipped);
    const status = failed ? 'FAILED' : (skipped ? 'SKIPPED_CLEAN' : 'COMPLETED');
    const syncRunId = `midnight-store-${syncedAt}-${applicationId}`.slice(0, 180);
    const payload = {
      application_id: applicationId,
      stage: 'midnight_full_sync',
      error: app.error || null,
      skipped,
      skip_reason: app.reason || null,
      item_count: app.item_count || 0,
      mode: result.mode || 'midnight_full_sync',
    };
    try {
      await pool.query(
        `
        INSERT INTO engagement_reporting.sync_run (
          sync_run_id, snapshot_run_id, resource_type, sync_type, idempotency_key,
          status, started_at, completed_at, record_count, correlation_id
        ) VALUES (
          $1, NULL, $2, 'FULL', $3,
          $4, $5::timestamptz, $5::timestamptz, $6, $7
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        `,
        [
          syncRunId,
          'midnight_record_sync',
          syncRunId,
          status,
          syncedAt,
          Number(app.item_count || 0),
          JSON.stringify(payload),
        ],
      );
      written += 1;
    } catch (err) {
      console.warn('[midnight-sync-log] persist failed:', err.message || err);
    }
    if (failed || app.reason === 'list_budget_exhausted') {
      console.error('[midnight-record-sync] missed', applicationId, app.error || app.reason);
    }
  }
  return { written };
}

async function persistHourlyIncrementalSyncLog(pool, result) {
  if (!pool || !result || result.skipped) return { written: 0 };
  const syncedAt = result.synced_at || new Date().toISOString();
  let written = 0;

  for (const app of result.results || []) {
    const applicationId = app.application_id || '';
    const applicationName = app.application_name || applicationId;
    const fieldRows = Array.isArray(app.field_sync) ? app.field_sync : [];

    if (!fieldRows.length && (app.errors || []).some((err) => err.stage === 'field_sync')) {
      const err = (app.errors || []).find((item) => item.stage === 'field_sync');
      await insertHourlyRow(pool, {
        syncedAt,
        applicationId,
        applicationName,
        processId: null,
        stage: 'field_sync',
        status: 'FAILED',
        recordCount: 0,
        error: err?.message || 'Field sync failed',
      });
      written += 1;
    }

    for (const row of fieldRows) {
      const failed = row.ok === false;
      await insertHourlyRow(pool, {
        syncedAt,
        applicationId,
        applicationName,
        processId: row.process_id || null,
        stage: 'field_sync',
        status: failed ? 'FAILED' : 'COMPLETED',
        recordCount: Number(row.filtered_count || row.item_count || row.count || 0),
        error: failed ? row.error || row.code || 'Field sync failed' : null,
        skipped: Boolean(row.skipped),
        skipReason: row.reason || null,
      });
      written += 1;
    }

    const engagementError = (app.errors || []).find((err) => err.stage === 'engagement');
    if (engagementError || app.engagement) {
      await insertHourlyRow(pool, {
        syncedAt,
        applicationId,
        applicationName,
        processId: null,
        stage: 'engagement',
        status: engagementError ? 'FAILED' : 'COMPLETED',
        recordCount: Number(
          app.engagement?.item_count
          ?? app.timestamps?.records
          ?? app.engagement?.user_count
          ?? 0,
        ),
        error: engagementError ? engagementError.message : null,
        skipped: Boolean(app.engagement_skipped || app.engagement?.skipped),
        skipReason: app.engagement?.reason || null,
      });
      written += 1;
    }
  }

  return { written };
}

async function insertHourlyRow(pool, row) {
  const processKey = row.processId || row.stage || 'app';
  const syncRunId = `hourly-inc-${row.syncedAt}-${row.applicationId}-${processKey}`.slice(0, 180);
  const payload = {
    application_id: row.applicationId,
    application_name: row.applicationName,
    process_id: row.processId,
    stage: row.stage,
    error: row.error || null,
    skipped: Boolean(row.skipped),
    skip_reason: row.skipReason || null,
  };
  try {
    await pool.query(
      `
      INSERT INTO engagement_reporting.sync_run (
        sync_run_id, snapshot_run_id, resource_type, sync_type, idempotency_key,
        status, started_at, completed_at, record_count, correlation_id
      ) VALUES (
        $1, NULL, $2, 'INCREMENTAL', $3,
        $4, $5::timestamptz, $5::timestamptz, $6, $7
      )
      ON CONFLICT (idempotency_key) DO NOTHING
      `,
      [
        syncRunId,
        `hourly_incremental:${row.stage}`,
        syncRunId,
        row.status,
        row.syncedAt,
        row.recordCount,
        JSON.stringify(payload),
      ],
    );
  } catch (err) {
    console.warn('[incremental-sync-log] persist failed:', err.message || err);
  }
}

function midnightKind(mode) {
  if (mode === 'morning_catchup') return 'Morning catch-up · stored records';
  if (mode === 'evening_catchup') return 'Evening catch-up · stored records';
  if (mode === 'deploy_fill') return 'Deploy fill · stored records';
  return 'Midnight full sync · stored records';
}

async function loadIncrementalSyncLogs(pool, { environment = 'production', limit = 80 } = {}) {
  const cap = Math.min(Math.max(Number(limit) || 80, 10), 400);
  const perSource = Math.min(Math.max(cap, 40), 120);
  const items = [];

  try {
    const { rows } = await pool.query(
      `
      SELECT sync_run_id, resource_type, status, started_at, completed_at, record_count, correlation_id
      FROM engagement_reporting.sync_run
      WHERE sync_type = 'INCREMENTAL'
        AND resource_type LIKE 'hourly_incremental%'
      ORDER BY COALESCE(completed_at, started_at) DESC NULLS LAST
      LIMIT $1
      `,
      [perSource],
    );
    for (const row of rows) {
      const meta = parseCorrelation(row.correlation_id);
      const mapped = mapOutcome(row.status, {
        startedAt: row.started_at,
        errorMessage: meta.error,
        staleLabel: 'Hourly incremental sync started but never finished.',
      });
      items.push({
        id: row.sync_run_id,
        source: 'hourly_incremental',
        kind: meta.stage === 'engagement' ? 'Hourly incremental · engagement cache' : 'Hourly incremental · field sync',
        application_id: meta.application_id || null,
        application_name: meta.application_name || meta.application_id || '—',
        process_id: meta.process_id || null,
        status: mapped.outcome,
        raw_status: row.status,
        started_at: row.started_at,
        completed_at: row.completed_at,
        item_count: row.record_count,
        reason: mapped.reason,
        skipped: Boolean(meta.skipped),
        skip_reason: meta.skip_reason || null,
      });
    }
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }

  try {
    const { rows } = await pool.query(
      `
      SELECT sync_run_id, status, started_at, completed_at, record_count, correlation_id
      FROM engagement_reporting.sync_run
      WHERE sync_type = 'FULL'
        AND resource_type = 'midnight_record_sync'
      ORDER BY COALESCE(completed_at, started_at) DESC NULLS LAST
      LIMIT $1
      `,
      [perSource],
    );
    for (const row of rows) {
      const meta = parseCorrelation(row.correlation_id);
      const mapped = mapOutcome(row.status, {
        startedAt: row.started_at,
        errorMessage: meta.error,
        staleLabel: 'Midnight record sync started but never finished.',
      });
      items.push({
        id: row.sync_run_id,
        source: 'midnight_record_sync',
        kind: midnightKind(meta.mode),
        application_id: meta.application_id || null,
        application_name: meta.application_id || '—',
        process_id: null,
        status: mapped.outcome,
        raw_status: row.status,
        started_at: row.started_at,
        completed_at: row.completed_at,
        item_count: row.record_count,
        reason: mapped.reason || meta.skip_reason || null,
        skipped: Boolean(meta.skipped),
        skip_reason: meta.skip_reason || null,
      });
    }
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }

  try {
    const { rows } = await pool.query(
      `
      SELECT snapshot_run_id, application_id, process_id, status,
             created_at, load_completed_at, item_record_count, source_manifest
      FROM engagement_reporting.snapshot_run
      WHERE environment = $1
        AND application_id <> 'KISSFLOW_USER_DIRECTORY'
        AND snapshot_run_id NOT LIKE 'login-refresh-%'
        AND created_at >= now() - interval '14 days'
      ORDER BY created_at DESC
      LIMIT $2
      `,
      [environment, perSource],
    );
    for (const row of rows) {
      const manifest = row.source_manifest && typeof row.source_manifest === 'object' ? row.source_manifest : {};
      const mapped = mapOutcome(row.status, {
        startedAt: row.created_at,
        errorMessage: manifest.error || manifest.error_message || manifest.reason,
        evidence: manifest,
        staleLabel: 'Schedule ingest stayed in progress and did not finish.',
      });
      items.push({
        id: row.snapshot_run_id,
        source: 'schedule_ingest',
        kind: ingestKind(row.snapshot_run_id),
        application_id: row.application_id,
        application_name: row.application_id,
        process_id: row.process_id,
        status: mapped.outcome,
        raw_status: row.status,
        started_at: row.created_at,
        completed_at: row.load_completed_at || row.created_at,
        item_count: row.item_record_count,
        reason: mapped.reason,
        skipped: false,
        skip_reason: null,
      });
    }
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }

  try {
    const { rows } = await pool.query(
      `
      SELECT sync_run_id::text AS id, application_id, process_id, kind, status,
             started_at, completed_at, item_count, error_message, evidence
      FROM kissflow_mirror.sync_run
      WHERE environment = $1
        AND kind IN ('mail_presync', 'reconcile', 'queue_apply', 'live_upsert', 'bootstrap')
        AND started_at >= now() - interval '14 days'
      ORDER BY started_at DESC
      LIMIT $2
      `,
      [environment, perSource],
    );
    for (const row of rows) {
      const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence : {};
      const mapped = mapOutcome(row.status, {
        startedAt: row.started_at,
        errorMessage: row.error_message,
        evidence,
        staleLabel:
          row.kind === 'mail_presync'
            ? 'Mail pre-sync started but never finished. The schedule may have continued from the existing snapshot.'
            : row.kind === 'live_upsert'
              ? 'Mirror live upsert started but never finished.'
              : 'Mirror sync started but never finished.',
      });
      const kindLabel =
        row.kind === 'mail_presync'
          ? 'Mail pre-sync'
          : row.kind === 'reconcile'
            ? 'Mirror reconcile'
            : row.kind === 'live_upsert'
              ? 'Mirror live upsert'
              : row.kind === 'bootstrap'
                ? 'Mirror bootstrap'
                : 'Mirror queue apply';
      const softDeleted = evidence.soft_deleted != null ? ` · soft-deleted ${evidence.soft_deleted}` : '';
      items.push({
        id: row.id,
        source: 'mirror',
        kind: kindLabel,
        application_id: row.application_id || null,
        application_name: row.application_id || 'All applications',
        process_id: row.process_id || null,
        status: mapped.outcome,
        raw_status: row.status,
        started_at: row.started_at,
        completed_at: row.completed_at,
        item_count: row.item_count,
        reason: mapped.reason
          || (row.kind === 'live_upsert' && row.status === 'COMPLETED'
            ? `Live Kissflow → mirror (${row.item_count || 0} items${softDeleted})`
            : null),
        skipped: row.status === 'SKIPPED_CLEAN',
        skip_reason: evidence.reason || (row.status === 'SKIPPED_CLEAN' ? 'No Kissflow changes since last watermark' : null),
      });
    }
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }

  items.sort((a, b) => {
    const ta = new Date(a.completed_at || a.started_at || 0).getTime();
    const tb = new Date(b.completed_at || b.started_at || 0).getTime();
    return tb - ta;
  });

  // Keep every source. A newest-N slice hid retired mirror rows behind today's hourly logs.
  return {
    items,
    count: items.length,
    success_count: items.filter((row) => row.status === 'success').length,
    failed_count: items.filter((row) => row.status === 'failed').length,
    running_count: items.filter((row) => row.status === 'running').length,
  };
}

module.exports = {
  persistHourlyIncrementalSyncLog,
  persistMidnightRecordSyncLog,
  loadIncrementalSyncLogs,
  mapOutcome,
};
