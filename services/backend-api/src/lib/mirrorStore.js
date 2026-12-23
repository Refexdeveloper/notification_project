'use strict';

/**
 * kissflow_mirror — current-state Kissflow copy for analytics / non-admin reads
 * and scheduled-mail after dirty pre-sync.
 */

const crypto = require('crypto');
const { getPool, isDatabaseConfigured } = require('./db');
const { ENGAGEMENT_RECORDS_SCHEMA_VERSION } = require('./engagementCache');

function watermarkKey(environment, applicationId, processId) {
  return `${environment}:${applicationId}:${processId}:mirror_items`;
}

function payloadHash(payload) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 40);
}

function pickModifiedAt(payload, fallback) {
  const sp = payload && typeof payload === 'object' ? payload : {};
  const candidates = [
    sp._modified_at,
    sp.Modified_At,
    sp.modified_at,
    sp._updated_at,
    sp.Updated_At,
  ];
  for (const c of candidates) {
    if (!c) continue;
    const d = new Date(c);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return fallback ? new Date(fallback) : null;
}

function pickEntity(payload) {
  const sp = payload && typeof payload === 'object' ? payload : {};
  const e = sp.Entity;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') return e.Name || e.Value || e.v || null;
  return sp.EntityFlow?.Name || sp.Company?.Name || sp.Company || null;
}

/**
 * kissflow_mirror is retired: dashboards, records and scheduled mail read engagement_cache /
 * engagement_reporting (live Kissflow ingest). KISSFLOW_MIRROR_ENABLED=true is the rollback switch.
 */
function mirrorEnabled() {
  return String(process.env.KISSFLOW_MIRROR_ENABLED || '').trim().toLowerCase() === 'true';
}

async function schemaReady(client = getPool()) {
  if (!mirrorEnabled()) return false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { rows } = await client.query(
        `SELECT to_regclass('kissflow_mirror.item') IS NOT NULL AS ok`,
      );
      return Boolean(rows[0]?.ok);
    } catch (err) {
      const msg = String(err && err.message || '');
      if (attempt === 0 && /pool after calling end|DATABASE_NOT_INITIALIZED/i.test(msg)) {
        try {
          const { initDatabase } = require('./db');
          await initDatabase();
          client = getPool();
          continue;
        } catch {
          /* fall through */
        }
      }
      // Transient query errors ≠ missing schema (avoids false MIRROR_SCHEMA_MISSING).
      if (/statement timeout|canceling statement|ECONNRESET|timeout/i.test(msg)) {
        console.warn('[mirror] schemaReady transient error:', msg);
        return true;
      }
      return false;
    }
  }
  return false;
}

async function startSyncRun(client, {
  environment,
  applicationId = null,
  processId = null,
  kind,
}) {
  const { rows } = await client.query(
    `INSERT INTO kissflow_mirror.sync_run (
       environment, application_id, process_id, kind, status
     ) VALUES ($1, $2, $3, $4, 'IN_PROGRESS')
     RETURNING sync_run_id::text AS id`,
    [environment, applicationId, processId, kind],
  );
  return rows[0].id;
}

async function finishSyncRun(client, syncRunId, {
  status,
  itemCount = 0,
  errorMessage = null,
  evidence = {},
}) {
  await client.query(
    `UPDATE kissflow_mirror.sync_run
     SET status = $2,
         completed_at = now(),
         item_count = $3,
         error_message = $4,
         evidence = COALESCE(evidence, '{}'::jsonb) || $5::jsonb
     WHERE sync_run_id = $1::uuid`,
    [syncRunId, status, itemCount, errorMessage, JSON.stringify(evidence)],
  );
}

async function upsertMirrorItem(client, row, { onlyIfNewer = false } = {}) {
  const modifiedAt = row.modified_at || pickModifiedAt(row.source_payload);
  const hash = row.row_hash || payloadHash(row.source_payload);
  // Snapshot reconcile must not overwrite fresher live upserts or resurrect
  // rows soft-deleted by a full live Get-all-items pass.
  // Null EXCLUDED.modified_at must not clobber an existing live timestamp.
  const conflictWhere = onlyIfNewer
    ? `WHERE kissflow_mirror.item.is_deleted = false
        AND kissflow_mirror.item.row_hash IS DISTINCT FROM EXCLUDED.row_hash
        AND (
          kissflow_mirror.item.modified_at IS NULL
          OR (
            EXCLUDED.modified_at IS NOT NULL
            AND EXCLUDED.modified_at >= kissflow_mirror.item.modified_at
          )
        )`
    : `WHERE kissflow_mirror.item.row_hash IS DISTINCT FROM EXCLUDED.row_hash
        OR kissflow_mirror.item.is_deleted = true`;
  await client.query(
    `INSERT INTO kissflow_mirror.item (
       environment, application_id, process_id, instance_id,
       process_status, current_step, stage, request_number, request_id,
       criticality, entity, requester_email, source_payload, row_hash,
       modified_at, synced_at, snapshot_run_id, is_deleted
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,now(),$16,false
     )
     ON CONFLICT (environment, process_id, instance_id) DO UPDATE SET
       application_id = EXCLUDED.application_id,
       process_status = EXCLUDED.process_status,
       current_step = EXCLUDED.current_step,
       stage = EXCLUDED.stage,
       request_number = EXCLUDED.request_number,
       request_id = EXCLUDED.request_id,
       criticality = EXCLUDED.criticality,
       entity = EXCLUDED.entity,
       requester_email = EXCLUDED.requester_email,
       source_payload = EXCLUDED.source_payload,
       row_hash = EXCLUDED.row_hash,
       modified_at = COALESCE(EXCLUDED.modified_at, kissflow_mirror.item.modified_at),
       synced_at = now(),
       snapshot_run_id = COALESCE(EXCLUDED.snapshot_run_id, kissflow_mirror.item.snapshot_run_id),
       is_deleted = false
     ${conflictWhere}`,
    [
      row.environment,
      row.application_id,
      row.process_id,
      row.instance_id,
      row.process_status || null,
      row.current_step || null,
      row.stage || null,
      row.request_number ?? null,
      row.request_id || null,
      row.criticality || null,
      row.entity || pickEntity(row.source_payload),
      row.requester_email || null,
      JSON.stringify(row.source_payload || {}),
      hash,
      modifiedAt,
      row.snapshot_run_id || null,
    ],
  );
}

async function setWatermark(client, {
  environment,
  applicationId,
  processId,
  watermarkValue = new Date(),
  reconcileOk = null,
}) {
  const key = watermarkKey(environment, applicationId, processId);
  await client.query(
    `INSERT INTO kissflow_mirror.sync_watermark (
       resource_key, environment, application_id, process_id,
       watermark_value, last_success_at, last_reconcile_at, last_reconcile_ok, updated_at
     ) VALUES ($1,$2,$3,$4,$5,now(),
       CASE WHEN $6::boolean IS NOT NULL THEN now() ELSE NULL END,
       COALESCE($6::boolean, false),
       now()
     )
     ON CONFLICT (resource_key) DO UPDATE SET
       watermark_value = GREATEST(
         COALESCE(kissflow_mirror.sync_watermark.watermark_value, '-infinity'::timestamptz),
         COALESCE(EXCLUDED.watermark_value, '-infinity'::timestamptz)
       ),
       last_success_at = now(),
       last_reconcile_at = CASE
         WHEN $6::boolean IS NOT NULL THEN now()
         ELSE kissflow_mirror.sync_watermark.last_reconcile_at
       END,
       last_reconcile_ok = CASE
         WHEN $6::boolean IS NOT NULL THEN $6::boolean
         ELSE kissflow_mirror.sync_watermark.last_reconcile_ok
       END,
       updated_at = now()`,
    [key, environment, applicationId, processId, watermarkValue, reconcileOk],
  );
}

async function getWatermark(client, environment, applicationId, processId) {
  const key = watermarkKey(environment, applicationId, processId);
  const { rows } = await client.query(
    `SELECT watermark_value, last_success_at, last_reconcile_at, last_reconcile_ok, overlap_seconds
     FROM kissflow_mirror.sync_watermark
     WHERE resource_key = $1`,
    [key],
  );
  return rows[0] || null;
}

/**
 * Copy latest completed engagement_reporting snapshots into kissflow_mirror.
 */
async function bootstrapMirrorFromSnapshots({
  environment = 'production',
  applicationId = null,
  pool = getPool(),
} = {}) {
  if (!isDatabaseConfigured()) {
    return { ok: false, reason: 'DATABASE_NOT_CONFIGURED' };
  }
  if (!(await schemaReady(pool))) {
    return { ok: false, reason: mirrorEnabled() ? 'MIRROR_SCHEMA_MISSING' : 'MIRROR_DISABLED' };
  }

  const client = await pool.connect();
  let syncRunId;
  try {
    await client.query('BEGIN');
    syncRunId = await startSyncRun(client, {
      environment,
      applicationId,
      kind: 'bootstrap',
    });

    const params = [environment];
    let appFilter = '';
    if (applicationId) {
      params.push(applicationId);
      appFilter = `AND p.application_id = $2`;
    }

    const { rows } = await client.query(
      `WITH latest AS (
         SELECT DISTINCT ON (i.environment, i.process_id, i.instance_id)
           i.environment,
           p.application_id,
           i.process_id,
           i.instance_id,
           i.process_status,
           i.current_step,
           i.stage,
           i.request_number,
           i.request_id,
           i.criticality,
           i.entity,
           i.requester_email,
           i.source_payload,
           i.row_hash,
           i.snapshot_run_id,
           i.snapshot_at
         FROM engagement_reporting.item i
         INNER JOIN engagement_reporting.process p
           ON p.environment = i.environment AND p.process_id = i.process_id
         INNER JOIN engagement_reporting.snapshot_run sr
           ON sr.snapshot_run_id = i.snapshot_run_id
         WHERE i.environment = $1
           AND sr.status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
           ${appFilter}
         ORDER BY i.environment, i.process_id, i.instance_id, i.snapshot_at DESC
       )
       SELECT * FROM latest`,
      params,
    );

    let upserted = 0;
    const touched = new Map();
    for (const row of rows) {
      await upsertMirrorItem(
        client,
        {
          ...row,
          modified_at: pickModifiedAt(row.source_payload, row.snapshot_at),
        },
        { onlyIfNewer: true },
      );
      upserted += 1;
      const tk = `${row.application_id}|${row.process_id}`;
      touched.set(tk, {
        applicationId: row.application_id,
        processId: row.process_id,
      });
    }

    for (const t of touched.values()) {
      await setWatermark(client, {
        environment,
        applicationId: t.applicationId,
        processId: t.processId,
        watermarkValue: new Date(),
        reconcileOk: true,
      });
    }

    await finishSyncRun(client, syncRunId, {
      status: 'COMPLETED',
      itemCount: upserted,
      evidence: { applications: [...new Set([...touched.values()].map((t) => t.applicationId))] },
    });
    await client.query('COMMIT');
    return { ok: true, item_count: upserted, sync_run_id: syncRunId };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (syncRunId) {
      try {
        await finishSyncRun(pool, syncRunId, {
          status: 'FAILED',
          errorMessage: err.message,
        });
      } catch {
        /* ignore */
      }
    }
    throw err;
  } finally {
    client.release();
  }
}

async function enqueueChange(client, {
  environment,
  applicationId,
  processId,
  instanceId,
  op = 'upsert',
  modifiedAt = null,
  payload = {},
}) {
  const hash = payloadHash(payload);
  const { rows: existing } = await client.query(
    `SELECT queue_id
     FROM kissflow_mirror.change_queue
     WHERE environment = $1
       AND process_id = $2
       AND instance_id = $3
       AND apply_status = 'PENDING'
       AND COALESCE(payload_hash, '') = $4
     LIMIT 1`,
    [environment, processId, instanceId, hash],
  );
  if (existing.length) return;
  await client.query(
    `INSERT INTO kissflow_mirror.change_queue (
       environment, application_id, process_id, instance_id,
       op, modified_at, payload, payload_hash, apply_status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,'PENDING')`,
    [
      environment,
      applicationId,
      processId,
      instanceId,
      op,
      modifiedAt,
      JSON.stringify(payload || {}),
      hash,
    ],
  );
}

/**
 * Enqueue latest snapshot items for an app/process (delta vs mirror row_hash).
 */
async function enqueueFromLatestSnapshot(client, {
  environment,
  applicationId,
  processId = null,
}) {
  const params = [environment, applicationId];
  let processFilter = '';
  if (processId) {
    params.push(processId);
    processFilter = `AND i.process_id = $3`;
  }

  const { rows } = await client.query(
    `WITH latest AS (
       SELECT DISTINCT ON (i.process_id, i.instance_id)
         p.application_id,
         i.process_id,
         i.instance_id,
         i.source_payload,
         i.row_hash,
         i.snapshot_at,
         i.process_status,
         i.current_step,
         i.stage,
         i.request_number,
         i.request_id,
         i.criticality,
         i.entity,
         i.requester_email,
         i.snapshot_run_id
       FROM engagement_reporting.item i
       INNER JOIN engagement_reporting.process p
         ON p.environment = i.environment AND p.process_id = i.process_id
       INNER JOIN engagement_reporting.snapshot_run sr
         ON sr.snapshot_run_id = i.snapshot_run_id
       WHERE i.environment = $1
         AND p.application_id = $2
         AND sr.status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
         ${processFilter}
       ORDER BY i.process_id, i.instance_id, i.snapshot_at DESC
     )
     SELECT l.*
     FROM latest l
     LEFT JOIN kissflow_mirror.item m
       ON m.environment = $1
      AND m.process_id = l.process_id
      AND m.instance_id = l.instance_id
     WHERE m.instance_id IS NULL
        OR (
          m.is_deleted = false
          AND m.row_hash IS DISTINCT FROM l.row_hash
          AND (
            m.modified_at IS NULL
            OR l.snapshot_at IS NULL
            OR l.snapshot_at >= m.modified_at
          )
        )`,
    params,
  );

  for (const row of rows) {
    await enqueueChange(client, {
      environment,
      applicationId: row.application_id,
      processId: row.process_id,
      instanceId: row.instance_id,
      modifiedAt: pickModifiedAt(row.source_payload, row.snapshot_at),
      payload: {
        ...row.source_payload,
        _mirror_meta: {
          process_status: row.process_status,
          current_step: row.current_step,
          stage: row.stage,
          request_number: row.request_number,
          request_id: row.request_id,
          criticality: row.criticality,
          entity: row.entity,
          requester_email: row.requester_email,
          snapshot_run_id: row.snapshot_run_id,
          row_hash: row.row_hash,
        },
      },
    });
  }
  return rows.length;
}

async function applyPendingQueue({
  environment = 'production',
  limit = 5000,
  pool = getPool(),
} = {}) {
  if (!(await schemaReady(pool))) {
    return { ok: false, reason: mirrorEnabled() ? 'MIRROR_SCHEMA_MISSING' : 'MIRROR_DISABLED' };
  }
  const client = await pool.connect();
  let syncRunId;
  try {
    await client.query('BEGIN');
    syncRunId = await startSyncRun(client, { environment, kind: 'queue_apply' });
    const { rows } = await client.query(
      `SELECT queue_id, environment, application_id, process_id, instance_id,
              op, modified_at, payload, payload_hash
       FROM kissflow_mirror.change_queue
       WHERE environment = $1 AND apply_status = 'PENDING'
       ORDER BY queue_id
       LIMIT $2
       FOR UPDATE SKIP LOCKED`,
      [environment, limit],
    );

    let applied = 0;
    for (const q of rows) {
      try {
        if (q.op === 'delete') {
          await client.query(
            `UPDATE kissflow_mirror.item
             SET is_deleted = true, synced_at = now()
             WHERE environment = $1 AND process_id = $2 AND instance_id = $3`,
            [q.environment, q.process_id, q.instance_id],
          );
        } else {
          const meta = q.payload?._mirror_meta || {};
          const sourcePayload = { ...(q.payload || {}) };
          delete sourcePayload._mirror_meta;
          await upsertMirrorItem(
            client,
            {
              environment: q.environment,
              application_id: q.application_id,
              process_id: q.process_id,
              instance_id: q.instance_id,
              process_status: meta.process_status || sourcePayload._status || null,
              current_step: meta.current_step || null,
              stage: meta.stage || null,
              request_number: meta.request_number ?? null,
              request_id: meta.request_id || sourcePayload.Request_ID || null,
              criticality: meta.criticality || null,
              entity: meta.entity || null,
              requester_email: meta.requester_email || null,
              source_payload: sourcePayload,
              row_hash: meta.row_hash || q.payload_hash,
              modified_at: q.modified_at,
              snapshot_run_id: meta.snapshot_run_id || null,
            },
            { onlyIfNewer: true },
          );
          await setWatermark(client, {
            environment: q.environment,
            applicationId: q.application_id,
            processId: q.process_id,
            watermarkValue: q.modified_at || new Date(),
          });
        }
        await client.query(
          `UPDATE kissflow_mirror.change_queue
           SET apply_status = 'APPLIED', applied_at = now()
           WHERE queue_id = $1`,
          [q.queue_id],
        );
        applied += 1;
      } catch (err) {
        await client.query(
          `UPDATE kissflow_mirror.change_queue
           SET apply_status = 'FAILED', error_message = $2
           WHERE queue_id = $1`,
          [q.queue_id, err.message],
        );
        await client.query(
          `INSERT INTO kissflow_mirror.dlq (
             queue_id, environment, application_id, process_id, instance_id, reason, payload
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
          [
            q.queue_id,
            q.environment,
            q.application_id,
            q.process_id,
            q.instance_id,
            err.message,
            JSON.stringify(q.payload || {}),
          ],
        );
      }
    }

    await finishSyncRun(client, syncRunId, {
      status: 'COMPLETED',
      itemCount: applied,
      evidence: { pending_seen: rows.length },
    });
    await client.query('COMMIT');
    return { ok: true, applied, pending_seen: rows.length, sync_run_id: syncRunId };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Close hung sync_run rows so Sync logs / status stay truthful. */
async function closeStaleSyncRuns(pool = getPool(), { olderThanMinutes = 45 } = {}) {
  if (!(await schemaReady(pool))) return { closed: 0 };
  const { rowCount } = await pool.query(
    `UPDATE kissflow_mirror.sync_run
     SET status = 'FAILED',
         completed_at = now(),
         error_message = COALESCE(error_message, 'stale_in_progress_auto_closed')
     WHERE status = 'IN_PROGRESS'
       AND started_at < now() - ($1::text || ' minutes')::interval`,
    [String(Math.max(15, Number(olderThanMinutes) || 45))],
  );
  return { closed: Number(rowCount || 0) };
}

/**
 * Full reconcile: enqueue deltas from engagement_reporting then apply.
 * Runs per application with a raised statement_timeout so midnight/05:30
 * jobs do not die on the default 30s pool guardrail.
 */
async function reconcileMirror({
  environment = 'production',
  applicationId = null,
  pool = getPool(),
} = {}) {
  if (!(await schemaReady(pool))) {
    return { ok: false, reason: mirrorEnabled() ? 'MIRROR_SCHEMA_MISSING' : 'MIRROR_DISABLED' };
  }

  await closeStaleSyncRuns(pool).catch(() => undefined);

  const appParams = [environment];
  let appFilter = '';
  if (applicationId) {
    appParams.push(applicationId);
    appFilter = 'AND application_id = $2';
  }
  const { rows: apps } = await pool.query(
    `SELECT DISTINCT environment, application_id, process_id
     FROM engagement_reporting.process
     WHERE environment = $1 AND is_current = true ${appFilter}
     ORDER BY application_id, process_id`,
    appParams,
  );

  // Group processes by application so one heavy app cannot abort the whole job.
  const byApp = new Map();
  for (const row of apps) {
    const list = byApp.get(row.application_id) || [];
    list.push(row);
    byApp.set(row.application_id, list);
  }

  let enqueued = 0;
  const perApp = [];
  let syncRunId = null;

  const client = await pool.connect();
  try {
    await client.query("SET statement_timeout = '900000'"); // 15 min for snapshot delta scan
    syncRunId = await startSyncRun(client, {
      environment,
      applicationId,
      kind: 'reconcile',
    });

    for (const [appId, procs] of byApp.entries()) {
      let appEnqueued = 0;
      let appError = null;
      try {
        for (const app of procs) {
          appEnqueued += await enqueueFromLatestSnapshot(client, {
            environment: app.environment,
            applicationId: app.application_id,
            processId: app.process_id,
          });
        }
      } catch (err) {
        appError = err.message || String(err);
        console.error('[mirror-reconcile]', appId, appError);
      }
      enqueued += appEnqueued;
      perApp.push({
        application_id: appId,
        processes: procs.length,
        enqueued: appEnqueued,
        error: appError,
      });
    }

    const failedApps = perApp.filter((a) => a.error).length;
    await finishSyncRun(client, syncRunId, {
      status: failedApps ? (failedApps === perApp.length ? 'FAILED' : 'PARTIAL') : 'COMPLETED',
      itemCount: enqueued,
      evidence: { processes: apps.length, enqueued, per_app: perApp },
      errorMessage: failedApps ? `${failedApps} application(s) failed enqueue` : null,
    });
  } catch (err) {
    if (syncRunId) {
      try {
        await finishSyncRun(client, syncRunId, {
          status: 'FAILED',
          errorMessage: err.message,
        });
      } catch {
        /* ignore */
      }
    }
    client.release();
    throw err;
  }
  client.release();

  const applied = await applyPendingQueue({ environment, pool });
  // Mark reconcile OK on watermarks for touched apps
  if (applicationId) {
    const { rows: procs } = await pool.query(
      `SELECT process_id FROM engagement_reporting.process
       WHERE environment = $1 AND application_id = $2 AND is_current = true`,
      [environment, applicationId],
    );
    for (const p of procs) {
      await setWatermark(pool, {
        environment,
        applicationId,
        processId: p.process_id,
        reconcileOk: true,
      });
    }
  } else {
    await pool.query(
      `UPDATE kissflow_mirror.sync_watermark
       SET last_reconcile_at = now(), last_reconcile_ok = true, updated_at = now()
       WHERE environment = $1`,
      [environment],
    );
  }

  return {
    ok: true,
    sync_run_id: syncRunId,
    apply: applied,
  };
}

/**
 * Mail T-2h dirty check. Returns { dirty, reason, skipped }.
 * If dirty, runs reconcile for the application.
 */
async function mailPresyncIfDirty({
  environment = 'production',
  applicationId,
  processId = null,
  force = false,
  pool = getPool(),
} = {}) {
  if (!applicationId) {
    return { ok: false, reason: 'APPLICATION_ID_REQUIRED' };
  }
  if (!(await schemaReady(pool))) {
    return { ok: false, reason: mirrorEnabled() ? 'MIRROR_SCHEMA_MISSING' : 'MIRROR_DISABLED' };
  }

  const client = await pool.connect();
  let syncRunId;
  let dirty = force;
  let reason = force ? 'forced' : 'clean';
  try {
    syncRunId = await startSyncRun(client, {
      environment,
      applicationId,
      processId,
      kind: 'mail_presync',
    });

    const procs = processId
      ? [{ process_id: processId }]
      : (
        await client.query(
          `SELECT process_id FROM engagement_reporting.process
           WHERE environment = $1 AND application_id = $2 AND is_current = true`,
          [environment, applicationId],
        )
      ).rows;

    if (!dirty) {
      for (const p of procs) {
        const wm = await getWatermark(client, environment, applicationId, p.process_id);
        if (!wm?.last_reconcile_ok) {
          dirty = true;
          reason = 'last_reconcile_failed_or_missing';
          break;
        }
        // Morning 05:30 must have succeeded within ~20h for evening; if never OK → dirty
        if (!wm.last_success_at) {
          dirty = true;
          reason = 'no_watermark';
          break;
        }
      }
    }

    if (!dirty) {
      // Compare row counts / hash drift vs latest engagement snapshot
      for (const p of procs) {
        const n = await enqueueFromLatestSnapshot(client, {
          environment,
          applicationId,
          processId: p.process_id,
        });
        if (n > 0) {
          dirty = true;
          reason = `delta_items:${n}`;
          break;
        }
      }
    }

    if (!dirty) {
      await finishSyncRun(client, syncRunId, {
        status: 'SKIPPED_CLEAN',
        itemCount: 0,
        evidence: { reason },
      });
      return {
        ok: true,
        dirty: false,
        skipped: true,
        reason,
        sync_run_id: syncRunId,
      };
    }

    await finishSyncRun(client, syncRunId, {
      status: 'IN_PROGRESS',
      evidence: { reason, dirty: true },
    });
  } finally {
    client.release();
  }

  // Dirty: pull live engagement metrics into PG cache first (Kissflow hit for mail plane only).
  try {
    const { fetchLiveAppMetrics } = require('./kissflowLiveMetrics');
    await fetchLiveAppMetrics(environment, applicationId, { persistCache: true });
  } catch (err) {
    console.warn('[mirror-presync] Kissflow engagement refresh failed:', err.message || err);
  }

  const result = await reconcileMirror({ environment, applicationId, pool });
  await finishSyncRun(pool, syncRunId, {
    status: result.ok ? 'COMPLETED' : 'FAILED',
    itemCount: result.apply?.applied || 0,
    evidence: { dirty: true, reason, reconcile: result },
  }).catch(() => undefined);

  return {
    ok: true,
    dirty: true,
    skipped: false,
    reason,
    sync_run_id: syncRunId,
    reconcile: result,
  };
}

async function mirrorItemCount(pool, environment, applicationId) {
  if (!(await schemaReady(pool))) return 0;
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n
     FROM kissflow_mirror.item
     WHERE environment = $1 AND application_id = $2 AND is_deleted = false`,
    [environment, applicationId],
  );
  return Number(rows[0]?.n || 0);
}

/** Lightweight freshness probe — avoids rebuilding all mirror payloads when cache is newer. */
async function mirrorFreshness(pool, environment, applicationId) {
  if (!(await schemaReady(pool))) return { count: 0, synced_at: null };
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n, MAX(synced_at) AS synced_at
     FROM kissflow_mirror.item
     WHERE environment = $1 AND application_id = $2 AND is_deleted = false`,
    [environment, applicationId],
  );
  return {
    count: Number(rows[0]?.n || 0),
    synced_at: rows[0]?.synced_at ? new Date(rows[0].synced_at).toISOString() : null,
  };
}

let liveUpsertKindReady = false;

async function ensureLiveUpsertKindAllowed(client) {
  if (liveUpsertKindReady) return;
  try {
    await client.query(`
      ALTER TABLE kissflow_mirror.sync_run
        DROP CONSTRAINT IF EXISTS kissflow_mirror_sync_run_kind_chk
    `);
    await client.query(`
      ALTER TABLE kissflow_mirror.sync_run
        ADD CONSTRAINT kissflow_mirror_sync_run_kind_chk CHECK (
          kind IN ('bootstrap', 'queue_apply', 'reconcile', 'mail_presync', 'live_upsert')
        )
    `);
    liveUpsertKindReady = true;
  } catch (err) {
    // Concurrent deploy may race; allow insert to validate.
    if (/already exists/i.test(String(err.message || ''))) {
      liveUpsertKindReady = true;
      return;
    }
    console.warn('[mirror] ensureLiveUpsertKindAllowed:', err.message || err);
  }
}

function pickRequestNumber(payload) {
  const sp = payload && typeof payload === 'object' ? payload : {};
  const n = sp._request_number ?? sp.Request_Number ?? sp.request_number;
  const num = Number(n);
  return Number.isFinite(num) ? Math.trunc(num) : null;
}

function pickRequestIdForMirror(applicationId, payload) {
  const sp = payload && typeof payload === 'object' ? payload : {};
  try {
    const { pickItsmRequestId, isItsmApp } = require('./appRecords');
    if (typeof isItsmApp === 'function' && isItsmApp(applicationId)) {
      const id = pickItsmRequestId(sp);
      if (id) return id;
    }
  } catch {
    /* ignore */
  }
  const candidates = [
    sp.Request_ID,
    sp.Request_Id,
    sp._request_number,
    sp.Ticket_ID,
    sp.Ticket_Number,
  ];
  for (const c of candidates) {
    const s = String(c || '').trim();
    if (s) return s;
  }
  return null;
}

function pickRequesterEmail(payload) {
  const sp = payload && typeof payload === 'object' ? payload : {};
  const person = sp.Requester || sp.Requested_By || sp._created_by || sp.Created_By;
  if (person && typeof person === 'object') {
    return person.Email || person.email || person.MailId || null;
  }
  return sp.Requester_Email || sp.requester_email || null;
}

/**
 * Upsert a full live Kissflow Get-all-items set into kissflow_mirror.
 * Soft-deletes mirror rows for this app that are absent from the live set.
 * Safe to call after engagement_cache persist; does not change incremental sync.
 */
async function upsertMirrorFromLiveItems({
  environment,
  applicationId,
  items = [],
  pool = getPool(),
  softDeleteMissing = true,
} = {}) {
  if (!isDatabaseConfigured()) return { ok: false, reason: 'DATABASE_NOT_CONFIGURED' };
  if (!(await schemaReady(pool))) return { ok: false, reason: 'SCHEMA_NOT_READY' };
  if (!applicationId) return { ok: false, reason: 'APPLICATION_ID_REQUIRED' };

  const list = Array.isArray(items) ? items : [];
  const client = await pool.connect();
  let syncRunId = null;
  try {
    await client.query("SET statement_timeout = '900000'");
    await ensureLiveUpsertKindAllowed(client);
    syncRunId = await startSyncRun(client, {
      environment,
      applicationId,
      kind: 'live_upsert',
    });

    let upserted = 0;
    const processIds = new Set();
    const seenProcessIds = [];
    const seenInstanceIds = [];

    for (const raw of list) {
      const processId = String(raw?._process_id || raw?.process_id || '').trim();
      const instanceId = String(raw?._id || raw?.instance_id || raw?.Id || '').trim();
      if (!processId || !instanceId) continue;

      processIds.add(processId);
      seenProcessIds.push(processId);
      seenInstanceIds.push(instanceId);

      const sourcePayload = { ...raw };
      await upsertMirrorItem(client, {
        environment,
        application_id: applicationId,
        process_id: processId,
        instance_id: instanceId,
        process_status: raw?._status || raw?.Status || null,
        current_step: raw?._current_step || raw?.Current_Step || null,
        stage: raw?._stage || raw?.Stage || null,
        request_number: pickRequestNumber(raw),
        request_id: pickRequestIdForMirror(applicationId, raw),
        criticality: raw?.Criticality || raw?.criticality || null,
        entity: pickEntity(raw),
        requester_email: pickRequesterEmail(raw),
        source_payload: sourcePayload,
        modified_at: pickModifiedAt(raw, new Date()),
        snapshot_run_id: null,
      });
      upserted += 1;
    }

    let softDeleted = 0;
    if (softDeleteMissing && seenInstanceIds.length > 0) {
      const existingCount = await mirrorItemCount(client, environment, applicationId);
      // Guard: incomplete Kissflow pages must not wipe most of the mirror.
      const minSafe = existingCount > 20 ? Math.floor(existingCount * 0.85) : 0;
      if (seenInstanceIds.length < minSafe) {
        console.warn(
          '[mirror-live-upsert] skip soft-delete (possible partial live fetch)',
          JSON.stringify({
            application_id: applicationId,
            live_count: seenInstanceIds.length,
            mirror_count: existingCount,
            min_safe: minSafe,
          }),
        );
      } else {
        const { rowCount } = await client.query(
          `UPDATE kissflow_mirror.item m
           SET is_deleted = true, synced_at = now()
           WHERE m.environment = $1
             AND m.application_id = $2
             AND m.is_deleted = false
             AND NOT EXISTS (
               SELECT 1
               FROM unnest($3::text[], $4::text[]) AS t(process_id, instance_id)
               WHERE t.process_id = m.process_id AND t.instance_id = m.instance_id
             )`,
          [environment, applicationId, seenProcessIds, seenInstanceIds],
        );
        softDeleted = Number(rowCount || 0);
      }
    }

    const now = new Date();
    for (const processId of processIds) {
      await setWatermark(client, {
        environment,
        applicationId,
        processId,
        watermarkValue: now,
        reconcileOk: true,
      });
    }

    await finishSyncRun(client, syncRunId, {
      status: 'COMPLETED',
      itemCount: upserted,
      evidence: {
        source: 'live_kissflow',
        soft_deleted: softDeleted,
        process_count: processIds.size,
      },
    });

    console.log(
      '[mirror-live-upsert]',
      JSON.stringify({
        environment,
        application_id: applicationId,
        upserted,
        soft_deleted: softDeleted,
        sync_run_id: syncRunId,
      }),
    );

    return {
      ok: true,
      item_count: upserted,
      soft_deleted: softDeleted,
      sync_run_id: syncRunId,
    };
  } catch (err) {
    console.error('[mirror-live-upsert]', err.message || err);
    if (syncRunId) {
      try {
        await finishSyncRun(client, syncRunId, {
          status: 'FAILED',
          errorMessage: err.message,
        });
      } catch {
        /* ignore */
      }
    }
    return { ok: false, reason: err.message || 'LIVE_UPSERT_FAILED' };
  } finally {
    client.release();
  }
}

/**
 * Ops / Sync logs: mirror vs engagement_cache freshness per application.
 */
async function loadMirrorStatus({ environment, applicationId = null, pool = getPool() } = {}) {
  if (!isDatabaseConfigured()) return { ok: false, reason: 'DATABASE_NOT_CONFIGURED' };
  if (!(await schemaReady(pool))) return { ok: false, reason: 'SCHEMA_NOT_READY', applications: [] };

  const params = [environment];
  let appFilter = '';
  if (applicationId) {
    params.push(applicationId);
    appFilter = `AND application_id = $2`;
  }

  const { rows: mirrorRows } = await pool.query(
    `SELECT application_id,
            COUNT(*) FILTER (WHERE is_deleted = false)::int AS item_count,
            MAX(synced_at) FILTER (WHERE is_deleted = false) AS synced_at,
            MAX(modified_at) FILTER (WHERE is_deleted = false) AS modified_at
     FROM kissflow_mirror.item
     WHERE environment = $1 ${appFilter}
     GROUP BY application_id
     ORDER BY application_id`,
    params,
  );

  const { rows: cacheRows } = await pool.query(
    `SELECT application_id,
            (source_payload->'engagement_cache'->>'fetched_at') AS fetched_at,
            COALESCE(jsonb_array_length(source_payload->'engagement_cache'->'records'), 0)::int AS record_count,
            source_payload->'engagement_cache'->>'data_source' AS data_source
     FROM engagement_reporting.application
     WHERE environment = $1 AND is_current = true ${appFilter}`,
    params,
  ).catch(() => ({ rows: [] }));

  const { rows: runRows } = await pool.query(
    `SELECT DISTINCT ON (application_id)
       application_id, kind, status, started_at, completed_at, item_count, error_message
     FROM kissflow_mirror.sync_run
     WHERE environment = $1
       AND application_id IS NOT NULL
       ${applicationId ? 'AND application_id = $2' : ''}
     ORDER BY application_id, started_at DESC`,
    params,
  ).catch(() => ({ rows: [] }));

  const cacheByApp = new Map(cacheRows.map((r) => [r.application_id, r]));
  const runByApp = new Map(runRows.map((r) => [r.application_id, r]));
  const appIds = new Set([
    ...mirrorRows.map((r) => r.application_id),
    ...cacheRows.map((r) => r.application_id),
  ]);

  const applications = [...appIds].sort().map((id) => {
    const m = mirrorRows.find((r) => r.application_id === id) || {};
    const c = cacheByApp.get(id) || {};
    const run = runByApp.get(id) || null;
    const mirrorMs = m.synced_at ? new Date(m.synced_at).getTime() : 0;
    const cacheMs = c.fetched_at ? new Date(c.fetched_at).getTime() : 0;
    const mirrorCount = Number(m.item_count || 0);
    const cacheCount = Number(c.record_count || 0);
    const countsAligned = cacheCount === 0
      ? mirrorCount === 0
      : Math.abs(mirrorCount - cacheCount) <= Math.max(5, Math.floor(cacheCount * 0.02));
    // Equal counts with a recent mirror mean UI is fine — don't flag lag-only noise.
    const mirrorBehind = Boolean(
      cacheMs
      && (
        (!mirrorMs && cacheCount > 0)
        || (mirrorMs + 60_000 < cacheMs && !countsAligned)
      ),
    );
    return {
      application_id: id,
      mirror_item_count: mirrorCount,
      mirror_synced_at: m.synced_at ? new Date(m.synced_at).toISOString() : null,
      mirror_modified_at: m.modified_at ? new Date(m.modified_at).toISOString() : null,
      cache_record_count: cacheCount,
      cache_fetched_at: c.fetched_at ? new Date(c.fetched_at).toISOString() : null,
      cache_data_source: c.data_source || null,
      mirror_lag_ms: cacheMs && mirrorMs ? Math.max(0, cacheMs - mirrorMs) : null,
      mirror_behind_cache: mirrorBehind,
      last_sync_run: run
        ? {
            kind: run.kind,
            status: run.status,
            started_at: run.started_at,
            completed_at: run.completed_at,
            item_count: run.item_count,
            error_message: run.error_message,
          }
        : null,
    };
  });

  return {
    ok: true,
    environment,
    applications,
    behind_count: applications.filter((a) => a.mirror_behind_cache).length,
  };
}

/**
 * Shape compatible with engagement_cache for dashboard builders.
 */
async function loadMirrorEngagementShape(pool, environment, applicationId) {
  if (!(await schemaReady(pool))) return null;
  const count = await mirrorItemCount(pool, environment, applicationId);
  if (!count) return null;

  const { rows } = await pool.query(
    `SELECT process_id, instance_id, process_status, source_payload, modified_at, synced_at
     FROM kissflow_mirror.item
     WHERE environment = $1 AND application_id = $2 AND is_deleted = false`,
    [environment, applicationId],
  );

  const { buildLiveRecordRows } = require('./appRecords');
  const rawItems = rows.map((r) => {
    const sp = r.source_payload && typeof r.source_payload === 'object' ? { ...r.source_payload } : {};
    if (!sp._process_id) sp._process_id = r.process_id;
    if (!sp._id && r.instance_id) sp._id = r.instance_id;
    if (!sp._status && r.process_status) sp._status = r.process_status;
    return sp;
  });
  const records = buildLiveRecordRows(rawItems, applicationId);
  const syncedAt = rows.reduce((max, r) => {
    const t = new Date(r.synced_at || r.modified_at || 0).getTime();
    return t > max ? t : max;
  }, 0);

  return {
    fetched_at: syncedAt ? new Date(syncedAt).toISOString() : new Date().toISOString(),
    snapshot_at: syncedAt ? new Date(syncedAt).toISOString() : new Date().toISOString(),
    data_source: 'kissflow_mirror',
    records,
    records_schema_version: ENGAGEMENT_RECORDS_SCHEMA_VERSION,
    items: [],
    totals: {},
    count: records.length,
  };
}

function isAnalyticsRole(role) {
  return String(role || '').toUpperCase() === 'ANALYTICS';
}

function shouldUseMirrorReads(role) {
  const upper = String(role || '').toUpperCase();
  return upper === 'ANALYTICS' || upper === 'VIEWER' || upper === 'OPERATOR' || upper === 'AUDITOR';
}

module.exports = {
  mirrorEnabled,
  schemaReady,
  bootstrapMirrorFromSnapshots,
  enqueueChange,
  enqueueFromLatestSnapshot,
  applyPendingQueue,
  reconcileMirror,
  mailPresyncIfDirty,
  upsertMirrorFromLiveItems,
  loadMirrorStatus,
  closeStaleSyncRuns,
  loadMirrorEngagementShape,
  mirrorItemCount,
  mirrorFreshness,
  getWatermark,
  setWatermark,
  watermarkKey,
  isAnalyticsRole,
  shouldUseMirrorReads,
  payloadHash,
};
