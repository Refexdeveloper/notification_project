'use strict';

const crypto = require('crypto');
const { normalizeProcessStatus, pickCurrentStep, pickString } = require('./kissflowClient');

function snapshotProcessStatus(raw) {
  const status = normalizeProcessStatus(raw);
  if (status === 'Completed' || status === 'Closed') return 'Completed';
  if (status === 'Withdrawn') return 'Withdrawn';
  return 'InProgress';
}

function asText(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object') return String(value.Name || value.name || value._id || '').trim();
  return '';
}

function requestNumberOf(raw) {
  const value = pickString(raw, ['_request_number', 'Request_Number', 'Request_ID']);
  return /^[0-9]+$/.test(value) ? Number(value) : null;
}

function assigneePeople(raw) {
  const value = raw?._current_assigned_to || raw?.Assigned_To || raw?.AssignedTo;
  const list = Array.isArray(value) ? value : (value ? [value] : []);
  const people = [];
  for (const entry of list) {
    if (!entry) continue;
    if (typeof entry === 'string') {
      people.push({ id: entry, name: entry, type: 'USER' });
      continue;
    }
    const kind = String(entry.Kind || entry.kind || 'User').toLowerCase();
    const type = kind.includes('role') ? 'APP_ROLE' : 'USER';
    const id = String(entry._id || entry.id || '').trim();
    if (!id) continue;
    people.push({ id, name: asText(entry.Name || entry.name) || id, type });
  }
  return people;
}

function stampPayload(raw, record) {
  const payload = { ...(raw || {}) };
  if (record?.modified_at && !payload._modified_at) payload._modified_at = record.modified_at;
  if (record?.closed_at && !payload._completed_at) payload._completed_at = record.closed_at;
  if (record?.created_at && !payload._created_at) payload._created_at = record.created_at;
  return payload;
}

function groupItemsByProcess(items) {
  const byProcess = new Map();
  for (const raw of items || []) {
    const processId = String(raw?._process_id || raw?.process_id || '').trim();
    const instanceId = String(raw?._id || raw?.id || '').trim();
    if (!processId || !instanceId) continue;
    if (!byProcess.has(processId)) byProcess.set(processId, []);
    byProcess.get(processId).push(raw);
  }
  return byProcess;
}

async function previousItemCount(client, environment, applicationId, processId) {
  const { rows } = await client.query(
    `SELECT COALESCE(item_record_count, 0)::int AS n
     FROM engagement_reporting.snapshot_run
     WHERE environment = $1
       AND application_id = $2
       AND process_id = $3
       AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
     ORDER BY COALESCE(load_completed_at, extraction_completed_at, created_at) DESC,
              COALESCE(item_record_count, 0) DESC
     LIMIT 1`,
    [environment, applicationId, processId],
  );
  return Number(rows[0]?.n || 0);
}

async function persistProcessSnapshot(client, {
  environment,
  applicationId,
  processId,
  items,
  recordsById,
  snapshotAt,
}) {
  const previous = await previousItemCount(client, environment, applicationId, processId);
  if (previous > 20 && items.length < Math.floor(previous * 0.85)) {
    return { process_id: processId, skipped: true, reason: 'partial_live_fetch', live: items.length, previous };
  }

  const runId = `hourly-store-${applicationId}-${processId}-${snapshotAt.replace(/[:.]/g, '')}`.slice(0, 180);
  await client.query(
    `INSERT INTO engagement_reporting.process (
       environment, process_id, application_id, process_name, first_seen_at, last_seen_at, is_current, source_payload
     ) VALUES ($1, $2, $3, $2, now(), now(), true, '{}'::jsonb)
     ON CONFLICT (environment, process_id) DO UPDATE SET last_seen_at = now()`,
    [environment, processId, applicationId],
  );
  await client.query(
    `INSERT INTO engagement_reporting.snapshot_run (
       snapshot_run_id, source_system, environment, application_id, process_id,
       extraction_started_at, extraction_completed_at, load_started_at, status,
       item_record_count, assignment_record_count, source_manifest
     ) VALUES ($1, 'KISSFLOW', $2, $3, $4, $5::timestamptz, $5::timestamptz, $5::timestamptz, 'IN_PROGRESS', $6, 0, $7::jsonb)
     ON CONFLICT (snapshot_run_id) DO NOTHING`,
    [
      runId,
      environment,
      applicationId,
      processId,
      snapshotAt,
      items.length,
      JSON.stringify({ source: 'hourly_engagement_store' }),
    ],
  );

  const itemRows = items.map((raw) => {
    const instanceId = String(raw._id || raw.id).trim();
    const record = recordsById.get(instanceId);
    const payload = stampPayload(raw, record);
    return {
      environment,
      process_id: processId,
      instance_id: instanceId,
      snapshot_at: snapshotAt,
      snapshot_run_id: runId,
      process_status: snapshotProcessStatus(raw),
      current_step: pickCurrentStep(raw) || null,
      stage: asText(raw._stage || raw.Stage) || null,
      request_number: requestNumberOf(raw),
      request_id: pickString(raw, ['Request_ID', 'Request_Id', '_request_number']) || instanceId,
      criticality: pickString(raw, ['Criticality', 'Priority']) || null,
      entity: record?.entity || pickString(raw, ['Entity', 'Employee_entity', 'Employee_Entity']) || null,
      requester_email: pickString(raw, ['Requester_Email', 'Email']) || null,
      source_payload: payload,
      row_hash: crypto.createHash('md5').update(JSON.stringify(payload)).digest('hex'),
    };
  });

  const chunkSize = 80;
  for (let i = 0; i < itemRows.length; i += chunkSize) {
    const chunk = itemRows.slice(i, i + chunkSize);
    await client.query(
      `INSERT INTO engagement_reporting.item (
         environment, process_id, instance_id, snapshot_at, snapshot_run_id,
         process_status, current_step, stage, request_number, request_id,
         criticality, entity, requester_email, source_payload, row_hash
       )
       SELECT
         x.environment, x.process_id, x.instance_id, x.snapshot_at::timestamptz, x.snapshot_run_id,
         x.process_status, x.current_step, x.stage, x.request_number, x.request_id,
         x.criticality, x.entity, x.requester_email, x.source_payload, x.row_hash
       FROM json_to_recordset($1::json) AS x(
         environment text, process_id text, instance_id text, snapshot_at text, snapshot_run_id text,
         process_status text, current_step text, stage text, request_number integer, request_id text,
         criticality text, entity text, requester_email text, source_payload jsonb, row_hash text
       )
       ON CONFLICT (environment, process_id, instance_id, snapshot_at) DO NOTHING`,
      [JSON.stringify(chunk)],
    );
  }

  let assignmentCount = 0;
  const principals = [];
  const assignments = [];
  for (const raw of items) {
    const instanceId = String(raw._id || raw.id).trim();
    for (const person of assigneePeople(raw)) {
      principals.push({
        environment,
        application_id: applicationId,
        principal_id: person.id,
        principal_type: person.type,
        principal_name: person.name,
      });
      assignments.push({
        environment,
        application_id: applicationId,
        process_id: processId,
        instance_id: instanceId,
        snapshot_at: snapshotAt,
        snapshot_run_id: runId,
        principal_id: person.id,
        principal_type: person.type,
      });
    }
  }

  const uniquePrincipals = [];
  const seenPrincipal = new Set();
  for (const row of principals) {
    const key = `${row.principal_id}::${row.principal_type}`;
    if (seenPrincipal.has(key)) continue;
    seenPrincipal.add(key);
    uniquePrincipals.push(row);
  }
  for (let i = 0; i < uniquePrincipals.length; i += chunkSize) {
    const chunk = uniquePrincipals.slice(i, i + chunkSize);
    await client.query(
      `INSERT INTO engagement_reporting.principal (
         environment, application_id, principal_id, principal_type, principal_name,
         first_seen_at, last_seen_at, is_current, source_payload
       )
       SELECT environment, application_id, principal_id, principal_type, principal_name,
              now(), now(), true, '{}'::jsonb
       FROM json_to_recordset($1::json) AS x(
         environment text, application_id text, principal_id text, principal_type text, principal_name text
       )
       ON CONFLICT (environment, application_id, principal_id, principal_type)
       DO UPDATE SET last_seen_at = now(),
                     principal_name = COALESCE(EXCLUDED.principal_name, engagement_reporting.principal.principal_name)`,
      [JSON.stringify(chunk)],
    );
  }
  for (let i = 0; i < assignments.length; i += chunkSize) {
    const chunk = assignments.slice(i, i + chunkSize);
    await client.query(
      `INSERT INTO engagement_reporting.item_assignment (
         environment, application_id, process_id, instance_id, snapshot_at, snapshot_run_id,
         principal_id, principal_type, assignment_source, source_payload
       )
       SELECT environment, application_id, process_id, instance_id, snapshot_at::timestamptz, snapshot_run_id,
              principal_id, principal_type, '_current_assigned_to', '{}'::jsonb
       FROM json_to_recordset($1::json) AS x(
         environment text, application_id text, process_id text, instance_id text, snapshot_at text,
         snapshot_run_id text, principal_id text, principal_type text
       )
       ON CONFLICT (environment, process_id, instance_id, snapshot_at, principal_id, principal_type) DO NOTHING`,
      [JSON.stringify(chunk)],
    );
    assignmentCount += chunk.length;
  }

  await client.query(
    `UPDATE engagement_reporting.snapshot_run
     SET status = 'COMPLETED',
         load_completed_at = now(),
         item_record_count = $2,
         assignment_record_count = $3,
         updated_at = now()
     WHERE snapshot_run_id = $1`,
    [runId, items.length, assignmentCount],
  );
  return { process_id: processId, skipped: false, run_id: runId, items: items.length, assignments: assignmentCount };
}

/**
 * Write the same live Get-all-items set into snapshot tables so scheduled
 * report SQL (users, pending, SLA) stays current without a send-time Kissflow pull.
 */
async function persistLiveItemsToSnapshot({
  pool,
  environment,
  applicationId,
  items,
  records = [],
} = {}) {
  if (!pool || !applicationId || !Array.isArray(items) || !items.length) {
    return { skipped: true, reason: 'no_items' };
  }
  const recordsById = new Map();
  for (const record of records || []) {
    const id = String(record.instance_id || record.id || '').trim();
    if (id) recordsById.set(id, record);
  }
  const snapshotAt = new Date().toISOString();
  const client = await pool.connect();
  const results = [];
  try {
    await client.query("SET statement_timeout = '180000'");
    for (const [processId, processItems] of groupItemsByProcess(items)) {
      try {
        results.push(await persistProcessSnapshot(client, {
          environment,
          applicationId,
          processId,
          items: processItems,
          recordsById,
          snapshotAt,
        }));
      } catch (err) {
        results.push({ process_id: processId, skipped: false, error: err.message || String(err) });
        console.warn('[hourly-store] snapshot persist failed:', applicationId, processId, err.message || err);
      }
    }
  } finally {
    client.release();
  }
  return { skipped: false, snapshot_at: snapshotAt, processes: results };
}

async function stampSnapshotTimestampsFromCache({
  pool,
  environment = 'production',
  applicationId,
  records = [],
} = {}) {
  if (!pool || !applicationId || !Array.isArray(records) || !records.length) {
    return { updated: 0 };
  }
  const rows = records
    .map((record) => ({
      instance_id: String(record.instance_id || record.id || '').trim(),
      process_id: String(record.kf_process_id || record.process_id || '').trim(),
      modified_at: record.modified_at || null,
      closed_at: record.closed_at || null,
      created_at: record.created_at || null,
    }))
    .filter((row) => row.instance_id && (row.modified_at || row.closed_at || row.created_at));
  if (!rows.length) return { updated: 0 };

  const { rows: runs } = await pool.query(
    `SELECT DISTINCT ON (process_id) snapshot_run_id, process_id
     FROM engagement_reporting.snapshot_run
     WHERE environment = $1
       AND application_id = $2
       AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
     ORDER BY process_id, COALESCE(load_completed_at, extraction_completed_at, created_at) DESC,
              COALESCE(item_record_count, 0) DESC`,
    [environment, applicationId],
  );
  if (!runs.length) return { updated: 0 };

  let updated = 0;
  for (const run of runs) {
    const scoped = rows.filter((row) => !row.process_id || row.process_id === run.process_id);
    for (let i = 0; i < scoped.length; i += 80) {
      const chunk = scoped.slice(i, i + 80);
      const result = await pool.query(
        `UPDATE engagement_reporting.item i
         SET source_payload = i.source_payload
           || CASE WHEN x.modified_at IS NOT NULL THEN jsonb_build_object('_modified_at', x.modified_at) ELSE '{}'::jsonb END
           || CASE WHEN x.closed_at IS NOT NULL THEN jsonb_build_object('_completed_at', x.closed_at) ELSE '{}'::jsonb END
           || CASE WHEN x.created_at IS NOT NULL AND coalesce(i.source_payload->>'_created_at', '') = ''
                   THEN jsonb_build_object('_created_at', x.created_at) ELSE '{}'::jsonb END
         FROM json_to_recordset($2::json) AS x(
           instance_id text, modified_at text, closed_at text, created_at text
         )
         WHERE i.snapshot_run_id = $1
           AND i.instance_id = x.instance_id`,
        [run.snapshot_run_id, JSON.stringify(chunk)],
      );
      updated += result.rowCount || 0;
    }
  }
  return { updated };
}

module.exports = {
  persistLiveItemsToSnapshot,
  stampSnapshotTimestampsFromCache,
  snapshotProcessStatus,
  assigneePeople,
  stampPayload,
  groupItemsByProcess,
};
