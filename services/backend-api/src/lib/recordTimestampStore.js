'use strict';

const { getPool } = require('./db');
const {
  resolveKissflowCredentials,
  kissflowGetUrl,
  pickDateTime,
  isItsmBusinessClosed,
} = require('./kissflowClient');
const { loadApplicationEngagementCache, saveEngagementCache } = require('./engagementCache');

const LOOKBACK_DAYS = Math.max(1, Number(process.env.RECORD_TIMESTAMP_LOOKBACK_DAYS || 7));
const HOURLY_DETAIL_LIMIT = Math.max(0, Number(process.env.RECORD_TIMESTAMP_HOURLY_LIMIT || 80));
const CATCHUP_DETAIL_LIMIT = Math.max(1, Number(process.env.RECORD_TIMESTAMP_CATCHUP_LIMIT || 1500));
const CATCHUP_BUDGET_MS = Math.max(30_000, Number(process.env.RECORD_TIMESTAMP_CATCHUP_BUDGET_MS || 20 * 60 * 1000));
const DETAIL_CONCURRENCY = Math.max(1, Number(process.env.RECORD_TIMESTAMP_CONCURRENCY || 4));

const CLOSED_AT_KEYS = [
  '_completed_at',
  '_closed_at',
  'Completed_On',
  'Closed_On',
  'Completed_Date',
  'Closed_Date',
  'Task_Completed_Date',
  'Completion_Date',
];
const MODIFIED_AT_KEYS = ['_modified_at', 'Modified_At', 'Column_JOmYm9Frwx', 'Column_QpPzei51U2'];

function isItsmApplicationId(applicationId) {
  const id = String(applicationId || '').toLowerCase();
  return id.includes('itsm') || id.includes('service_management');
}

function recordKey(processId, instanceId) {
  return `${String(processId || '').trim()}::${String(instanceId || '').trim()}`;
}

function asIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function withinLookback(createdAt, nowMs = Date.now(), days = LOOKBACK_DAYS) {
  const iso = asIso(createdAt);
  if (!iso) return false;
  return nowMs - new Date(iso).getTime() <= days * 24 * 60 * 60 * 1000;
}

function isClosedStatus(status) {
  const value = String(status || '').toLowerCase();
  return value === 'closed' || value === 'completed' || value === 'done';
}

function isOpenStatus(status) {
  const value = String(status || '').toLowerCase();
  return value === 'open' || value === 'inprogress' || value === 'pending' || value === 'draft';
}

function looksLikeProcessId(value) {
  return /_A\d+$/i.test(String(value || '').trim());
}

function unwrapDetail(data) {
  if (!data || typeof data !== 'object') return null;
  if (data._id || data._modified_at || data._created_at || data._status) return data;
  for (const key of ['Data', 'data', 'Item', 'item', 'Result']) {
    if (data[key] && typeof data[key] === 'object' && !Array.isArray(data[key])) return data[key];
  }
  return data;
}

function timestampsFromDetail(raw, applicationId) {
  const detail = unwrapDetail(raw);
  if (!detail) return null;
  let modifiedAt = pickDateTime(detail, MODIFIED_AT_KEYS);
  let closedAt = pickDateTime(detail, CLOSED_AT_KEYS);
  let agentClosedAt = pickDateTime(detail, ['Agent_Closed_At', 'agent_closed_at']);
  if (isItsmApplicationId(applicationId)) {
    try {
      const { extractItsmCloserMeta } = require('./appRecords');
      const closer = extractItsmCloserMeta(detail);
      modifiedAt = modifiedAt || closer.modified_at || null;
      closedAt = closedAt || closer.completed_at || null;
      agentClosedAt = agentClosedAt || closer.agent_closed_at || null;
    } catch {
      /* closer extract is optional when appRecords cannot load */
    }
  }
  const status = String(detail._status || detail.Status || detail.status || '').toLowerCase();
  const closed = status.includes('complete') || status === 'closed' || status === 'done'
    || (isItsmApplicationId(applicationId) && isItsmBusinessClosed(detail));
  if (!closedAt && closed) closedAt = agentClosedAt || modifiedAt;
  return {
    modified_at: modifiedAt,
    closed_at: closedAt,
    agent_closed_at: agentClosedAt,
  };
}

function mergeTimestamp(record, stamp) {
  const next = {
    ...record,
    modified_at: stamp?.modified_at || record?.modified_at || null,
    closed_at: stamp?.closed_at || record?.closed_at || null,
    agent_closed_at: stamp?.agent_closed_at || record?.agent_closed_at || null,
  };
  if (isOpenStatus(next.status)) next.closed_at = null;
  return next;
}

function needsTimestamp(record) {
  if (!record) return false;
  if (!record.modified_at) return true;
  return isClosedStatus(record.status) && !record.closed_at;
}

function candidateRank(record, previous) {
  const status = String(record.status || '').toLowerCase();
  const previousStatus = String(previous?.status || '').toLowerCase();
  const closed = isClosedStatus(status);
  const newlyClosed = closed && previousStatus && !isClosedStatus(previousStatus);
  if (newlyClosed) return 0;
  if (closed && !record.closed_at && withinLookback(record.created_at)) return 1;
  if (closed && !record.closed_at) return 2;
  if (!record.modified_at && withinLookback(record.created_at)) return 3;
  if (!record.modified_at) return 4;
  return 99;
}

function selectDetailCandidates(records, previousById, { limit = HOURLY_DETAIL_LIMIT } = {}) {
  const ranked = [];
  for (const record of records || []) {
    if (!needsTimestamp(record)) continue;
    const id = String(record.instance_id || record.id || '').trim();
    if (!id) continue;
    const rank = candidateRank(record, previousById.get(id));
    if (rank >= 99) continue;
    ranked.push({ record, rank });
  }
  ranked.sort((a, b) => a.rank - b.rank);
  return ranked.slice(0, Math.max(0, limit)).map((row) => row.record);
}

async function ensureTimestampTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS engagement_reporting.record_timestamp (
      environment       text NOT NULL,
      application_id    text NOT NULL,
      process_id        text NOT NULL,
      instance_id       text NOT NULL,
      status            text,
      created_at        timestamptz,
      modified_at       timestamptz,
      closed_at         timestamptz,
      agent_closed_at   timestamptz,
      detail_fetched_at timestamptz,
      updated_at        timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (environment, application_id, process_id, instance_id)
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS record_timestamp_app_updated_idx
      ON engagement_reporting.record_timestamp (environment, application_id, updated_at DESC)
  `);
}

async function loadStoredTimestamps(pool, environment, applicationId) {
  await ensureTimestampTable(pool);
  const { rows } = await pool.query(
    `SELECT process_id, instance_id, status, created_at, modified_at, closed_at, agent_closed_at
     FROM engagement_reporting.record_timestamp
     WHERE environment = $1 AND application_id = $2`,
    [environment, applicationId],
  );
  const byKey = new Map();
  const byInstance = new Map();
  for (const row of rows) {
    const stamp = {
      process_id: row.process_id,
      status: row.status || null,
      created_at: asIso(row.created_at),
      modified_at: asIso(row.modified_at),
      closed_at: asIso(row.closed_at),
      agent_closed_at: asIso(row.agent_closed_at),
    };
    byKey.set(recordKey(row.process_id, row.instance_id), stamp);
    if (!byInstance.has(row.instance_id)) byInstance.set(row.instance_id, stamp);
  }
  return { byKey, byInstance };
}

async function saveTimestamps(pool, environment, applicationId, rows) {
  if (!rows.length) return;
  await ensureTimestampTable(pool);
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100);
    const values = [];
    const params = [];
    chunk.forEach((row, index) => {
      const offset = index * 9;
      values.push(`($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}::timestamptz, $${offset + 7}::timestamptz, $${offset + 8}::timestamptz, $${offset + 9}::timestamptz)`);
      params.push(
        environment,
        applicationId,
        row.process_id,
        row.instance_id,
        row.status || null,
        row.created_at || null,
        row.modified_at || null,
        row.closed_at || null,
        row.agent_closed_at || null,
      );
    });
    await pool.query(
      `INSERT INTO engagement_reporting.record_timestamp (
         environment, application_id, process_id, instance_id, status,
         created_at, modified_at, closed_at, agent_closed_at, detail_fetched_at, updated_at
       )
       SELECT v.environment, v.application_id, v.process_id, v.instance_id, v.status,
              v.created_at, v.modified_at, v.closed_at, v.agent_closed_at, now(), now()
       FROM (VALUES ${values.join(', ')}) AS v(
         environment, application_id, process_id, instance_id, status,
         created_at, modified_at, closed_at, agent_closed_at
       )
       ON CONFLICT (environment, application_id, process_id, instance_id) DO UPDATE SET
         status = EXCLUDED.status,
         created_at = COALESCE(EXCLUDED.created_at, engagement_reporting.record_timestamp.created_at),
         modified_at = COALESCE(EXCLUDED.modified_at, engagement_reporting.record_timestamp.modified_at),
         closed_at = CASE
           WHEN lower(COALESCE(EXCLUDED.status, '')) IN ('open', 'inprogress', 'pending', 'draft') THEN NULL
           ELSE COALESCE(EXCLUDED.closed_at, engagement_reporting.record_timestamp.closed_at)
         END,
         agent_closed_at = COALESCE(EXCLUDED.agent_closed_at, engagement_reporting.record_timestamp.agent_closed_at),
         detail_fetched_at = CASE
           WHEN EXCLUDED.modified_at IS NOT NULL OR EXCLUDED.closed_at IS NOT NULL
             THEN now()
           ELSE engagement_reporting.record_timestamp.detail_fetched_at
         END,
         updated_at = now()`,
      params,
    );
  }
}

async function overlayPayloadTimestamps(pool, sql, params, applicationId, records) {
  const missing = records.filter(needsTimestamp);
  if (!missing.length) return records;
  try {
    const { rows } = await pool.query(sql, params);
    const byKey = new Map();
    const byInstance = new Map();
    for (const row of rows) {
      const stamp = timestampsFromDetail(row.source_payload, applicationId);
      if (!stamp || !(stamp.modified_at || stamp.closed_at)) continue;
      byKey.set(recordKey(row.process_id, row.instance_id), stamp);
      if (!byInstance.has(row.instance_id)) byInstance.set(row.instance_id, stamp);
    }
    if (!byKey.size && !byInstance.size) return records;
    return records.map((record) => {
      const instanceId = String(record.instance_id || record.id || '').trim();
      const stamp = byKey.get(recordKey(record.process_id, instanceId)) || byInstance.get(instanceId);
      return mergeTimestamp(record, stamp);
    });
  } catch (err) {
    console.warn('[record-timestamp] payload overlay skipped:', err.message || err);
    return records;
  }
}

async function overlaySnapshotTimestamps(pool, environment, applicationId, records) {
  const missing = records.filter(needsTimestamp);
  if (!missing.length) return records;
  const ids = [...new Set(missing.map((row) => String(row.instance_id || row.id || '')).filter(Boolean))];
  if (!ids.length) return records;
  return overlayPayloadTimestamps(
    pool,
    `SELECT DISTINCT ON (i.process_id, i.instance_id)
            i.process_id,
            i.instance_id,
            i.source_payload
     FROM engagement_reporting.item i
     WHERE i.environment = $1
       AND i.instance_id = ANY($2::text[])
     ORDER BY i.process_id, i.instance_id, i.snapshot_at DESC`,
    [environment, ids],
    applicationId,
    records,
  );
}

async function overlayMirrorTimestamps(pool, environment, applicationId, records) {
  const missing = records.filter(needsTimestamp);
  if (!missing.length) return records;
  return overlayPayloadTimestamps(
    pool,
    `SELECT process_id, instance_id, source_payload
     FROM kissflow_mirror.item
     WHERE environment = $1
       AND application_id = $2
       AND is_deleted = false`,
    [environment, applicationId],
    applicationId,
    records,
  );
}

async function loadProcessMap(pool, environment, applicationId, items, records) {
  const map = new Map();
  for (const raw of items || []) {
    const instanceId = String(raw?._id || raw?.id || '').trim();
    const processId = String(raw?._process_id || raw?.process_id || '').trim();
    if (instanceId && looksLikeProcessId(processId)) map.set(instanceId, processId);
  }
  for (const record of records || []) {
    const instanceId = String(record.instance_id || record.id || '').trim();
    const processId = String(record.process_id || '').trim();
    if (instanceId && looksLikeProcessId(processId) && !map.has(instanceId)) {
      map.set(instanceId, processId);
    }
  }
  const missing = (records || [])
    .map((record) => String(record.instance_id || record.id || '').trim())
    .filter((id) => id && !map.has(id));
  if (!missing.length) return map;
  try {
    const { rows } = await pool.query(
      `SELECT instance_id, process_id
       FROM kissflow_mirror.item
       WHERE environment = $1
         AND application_id = $2
         AND is_deleted = false
         AND instance_id = ANY($3::text[])`,
      [environment, applicationId, missing],
    );
    for (const row of rows) {
      if (row.instance_id && looksLikeProcessId(row.process_id)) map.set(row.instance_id, row.process_id);
    }
  } catch (err) {
    console.warn('[record-timestamp] process map skipped:', err.message || err);
  }
  return map;
}

async function mapPool(items, concurrency, mapper) {
  const out = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const chunk = items.slice(i, i + concurrency);
    out.push(...await Promise.all(chunk.map(mapper)));
  }
  return out;
}

async function fetchDetailTimestamps({ environment, applicationId, accountId, credentials, processId, instanceId }) {
  const appQs = applicationId ? `?_application_id=${encodeURIComponent(applicationId)}` : '';
  const { data } = await kissflowGetUrl({
    environment,
    credentials,
    urlPath: `/process/2/${encodeURIComponent(accountId)}/admin/${encodeURIComponent(processId)}/${encodeURIComponent(instanceId)}${appQs}`,
  });
  return timestampsFromDetail(data, applicationId);
}

function previousRecordMap(cache) {
  const map = new Map();
  for (const record of cache?.records || []) {
    const id = String(record.instance_id || record.id || '').trim();
    if (id) map.set(id, record);
  }
  return map;
}

function applyStoredStamp(record, stored) {
  const instanceId = String(record.instance_id || record.id || '').trim();
  const stamp = stored.byKey.get(recordKey(record.process_id, instanceId)) || stored.byInstance.get(instanceId);
  return mergeTimestamp(record, stamp);
}

/**
 * Fill closed_at / modified_at on the records hourly sync stores.
 * List payloads omit those fields, so known timestamps are reused and a bounded
 * Kissflow detail read fills the gaps needed for Closed Today.
 */
async function enrichStoredRecordTimestamps({
  pool = getPool(),
  environment,
  applicationId,
  accountId,
  items,
  records,
  mode = 'hourly',
  deadlineMs = 0,
}) {
  const previousCache = await loadApplicationEngagementCache(pool, environment, applicationId);
  const previousById = previousRecordMap(previousCache);
  const stored = await loadStoredTimestamps(pool, environment, applicationId);
  const processByInstance = await loadProcessMap(pool, environment, applicationId, items, records);

  let next = (records || []).map((record) => {
    const instanceId = String(record.instance_id || record.id || '').trim();
    const previous = previousById.get(instanceId);
    return applyStoredStamp(mergeTimestamp(record, previous), stored);
  });

  next = await overlayMirrorTimestamps(pool, environment, applicationId, next);
  next = await overlaySnapshotTimestamps(pool, environment, applicationId, next);

  const limit = mode === 'catchup' ? CATCHUP_DETAIL_LIMIT : HOURLY_DETAIL_LIMIT;
  const candidates = selectDetailCandidates(next, previousById, { limit });

  let fetched = 0;
  let failed = 0;
  if (candidates.length && accountId) {
    const credentials = await resolveKissflowCredentials(environment);
    const filled = await mapPool(candidates, DETAIL_CONCURRENCY, async (record) => {
      if (deadlineMs && Date.now() > deadlineMs) return null;
      const instanceId = String(record.instance_id || record.id || '').trim();
      const processId = processByInstance.get(instanceId);
      if (!instanceId || !processId) return null;
      try {
        const stamp = await fetchDetailTimestamps({
          environment,
          applicationId,
          accountId,
          credentials,
          processId,
          instanceId,
        });
        fetched += 1;
        return { instanceId, stamp };
      } catch (err) {
        failed += 1;
        console.warn('[record-timestamp] detail failed', applicationId, processId, instanceId, err.message || err);
        return null;
      }
    });
    const byInstance = new Map();
    for (const row of filled) {
      if (row?.stamp) byInstance.set(row.instanceId, row.stamp);
    }
    next = next.map((record) => {
      const hit = byInstance.get(String(record.instance_id || record.id || '').trim());
      return hit ? mergeTimestamp(record, hit) : record;
    });
  }

  await saveTimestamps(
    pool,
    environment,
    applicationId,
    next.map((record) => {
      const instanceId = String(record.instance_id || record.id || '').trim();
      return {
        process_id: processByInstance.get(instanceId) || (looksLikeProcessId(record.process_id) ? record.process_id : ''),
        instance_id: instanceId,
        status: record.status || null,
        created_at: record.created_at || null,
        modified_at: record.modified_at || null,
        closed_at: record.closed_at || null,
        agent_closed_at: record.agent_closed_at || null,
      };
    }).filter((row) => row.process_id && row.instance_id),
  );

  return {
    records: next,
    fetched,
    failed,
    missing: next.filter(needsTimestamp).length,
    candidates: candidates.length,
  };
}

async function resolveAccountId(pool, environment, applicationId) {
  const accountResult = await pool.query(
    `SELECT COALESCE(a.source_payload->>'kissflow_account_id', acc.kissflow_account_id) AS account_id
     FROM engagement_reporting.application a
     LEFT JOIN engagement_reporting.account acc
       ON acc.account_id = NULLIF(a.source_payload->>'account_id', '')::uuid
     WHERE a.environment = $1 AND a.application_id = $2 AND a.is_current = true
     LIMIT 1`,
    [environment, applicationId],
  );
  if (accountResult.rows[0]?.account_id) return accountResult.rows[0].account_id;
  const credentials = await resolveKissflowCredentials(environment);
  return credentials.accountId;
}

async function persistEnrichedCache(pool, environment, applicationId, cache, records) {
  await saveEngagementCache(pool, {
    environment,
    applicationId,
    payload: {
      ...cache,
      records,
      timestamp_enriched_at: new Date().toISOString(),
    },
  });
  try {
    const { stampSnapshotTimestampsFromCache } = require('./persistLiveSnapshot');
    await stampSnapshotTimestampsFromCache({ pool, environment, applicationId, records });
  } catch (err) {
    console.warn('[record-timestamp] snapshot stamp skipped:', err.message || err);
  }
}

async function enrichCachedApplicationTimestamps({
  environment = 'production',
  applicationId,
  mode = 'hourly',
  deadlineMs = 0,
} = {}) {
  const pool = getPool();
  const cache = await loadApplicationEngagementCache(pool, environment, applicationId);
  if (!cache || !Array.isArray(cache.records) || !cache.records.length) {
    return { application_id: applicationId, skipped: true, reason: 'cache_missing' };
  }
  const accountId = await resolveAccountId(pool, environment, applicationId);
  const items = cache.records.map((record) => ({
    _id: record.instance_id || record.id,
    _process_id: looksLikeProcessId(record.process_id) ? record.process_id : '',
  }));
  const enriched = await enrichStoredRecordTimestamps({
    pool,
    environment,
    applicationId,
    accountId,
    items,
    records: cache.records,
    mode,
    deadlineMs,
  });
  await persistEnrichedCache(pool, environment, applicationId, cache, enriched.records);
  return {
    application_id: applicationId,
    skipped: false,
    fetched: enriched.fetched,
    failed: enriched.failed,
    missing: enriched.missing,
    records: enriched.records.length,
  };
}

async function catchUpRecordTimestamps({ environment = 'production', applicationId = null } = {}) {
  const pool = getPool();
  const params = [environment];
  let sql = `SELECT application_id
             FROM engagement_reporting.application
             WHERE environment = $1 AND is_current = true`;
  if (applicationId) {
    params.push(applicationId);
    sql += ' AND application_id = $2';
  }
  sql += ' ORDER BY application_name';
  const { rows } = await pool.query(sql, params);
  const deadlineMs = Date.now() + CATCHUP_BUDGET_MS;
  const results = [];
  for (const row of rows) {
    if (String(row.application_id) === 'Procurement_to_Pay_A00') continue;
    if (Date.now() > deadlineMs) {
      results.push({ application_id: row.application_id, skipped: true, reason: 'budget_exhausted' });
      continue;
    }
    try {
      results.push(await enrichCachedApplicationTimestamps({
        environment,
        applicationId: row.application_id,
        mode: 'catchup',
        deadlineMs,
      }));
    } catch (err) {
      results.push({
        application_id: row.application_id,
        skipped: false,
        error: err.message || String(err),
      });
    }
  }
  return {
    environment,
    lookback_days: LOOKBACK_DAYS,
    results,
  };
}

module.exports = {
  LOOKBACK_DAYS,
  timestampsFromDetail,
  mergeTimestamp,
  needsTimestamp,
  selectDetailCandidates,
  enrichStoredRecordTimestamps,
  enrichCachedApplicationTimestamps,
  catchUpRecordTimestamps,
};
