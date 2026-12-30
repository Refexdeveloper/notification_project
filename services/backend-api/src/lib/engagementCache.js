'use strict';

/** Engagement payload cached on application.source_payload after live/bootstrap fetch. */

const ENGAGEMENT_CACHE_TTL_MS = Number(process.env.ENGAGEMENT_CACHE_TTL_MS || 1 * 60 * 60 * 1000);
/** ITSM tickets change constantly — 1h live cache looks like “old data” vs Kissflow. */
const ENGAGEMENT_CACHE_ITSM_TTL_MS = Number(process.env.ENGAGEMENT_CACHE_ITSM_TTL_MS || 10 * 60 * 1000);
/** Bump when record mapping changes (Assigned to / Company / ITSM Behalf Of / Entity / Request ID) so stale cache.records are not served. */
const ENGAGEMENT_RECORDS_SCHEMA_VERSION = 14;
/** Same floor as snapshot/mirror persist: a short live list must not replace stored records. */
const PARTIAL_RECORD_MIN_PREVIOUS = 20;
const PARTIAL_RECORD_RATIO = 0.85;

function storedRecordCount(cacheOrRecords) {
  if (Array.isArray(cacheOrRecords)) return cacheOrRecords.length;
  if (Array.isArray(cacheOrRecords?.records)) return cacheOrRecords.records.length;
  return 0;
}

function isPartialStoredRecordReplace(previousCount, nextCount) {
  const previous = Number(previousCount || 0);
  const next = Number(nextCount || 0);
  if (previous <= PARTIAL_RECORD_MIN_PREVIOUS) return false;
  if (next >= previous) return false;
  return next < Math.floor(previous * PARTIAL_RECORD_RATIO);
}

function isItsmApplicationId(applicationId) {
  const id = String(applicationId || '').toLowerCase();
  return id.includes('itsm') || id.includes('service_management');
}

function ttlForApplication(applicationId, fallbackMs = ENGAGEMENT_CACHE_TTL_MS) {
  if (isItsmApplicationId(applicationId)) return ENGAGEMENT_CACHE_ITSM_TTL_MS;
  return fallbackMs;
}

function readEngagementCache(sourcePayload) {
  const cache = sourcePayload && typeof sourcePayload === 'object' ? sourcePayload.engagement_cache : null;
  if (!cache || typeof cache !== 'object') return null;
  if (!Array.isArray(cache.items)) return null;
  if (!cache.fetched_at) return null;
  return cache;
}

function cacheAgeMs(cache) {
  if (!cache?.fetched_at) return Number.POSITIVE_INFINITY;
  const t = new Date(cache.fetched_at).getTime();
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY;
  return Date.now() - t;
}

function isEngagementCacheFresh(cache, ttlMs = ENGAGEMENT_CACHE_TTL_MS) {
  return Boolean(cache) && cacheAgeMs(cache) < ttlMs;
}

function engagementCacheFetchedAt(cache) {
  if (!cache?.fetched_at) return null;
  const t = new Date(cache.fetched_at);
  return Number.isNaN(t.getTime()) ? null : t;
}

/**
 * Prefer engagement_cache only when fresh and not older than the latest PostgreSQL snapshot.
 * Schedule ingest updates snapshots but not engagement_cache — stale cache must not win.
 */
function hasUsableEngagementRecords(cache) {
  return Boolean(
    cache
    && Array.isArray(cache.records)
    && cache.records.length
    && Number(cache.records_schema_version || 0) >= ENGAGEMENT_RECORDS_SCHEMA_VERSION
  );
}

function shouldPreferEngagementCache(cache, {
  ttlMs = ENGAGEMENT_CACHE_TTL_MS,
  snapshotAt = null,
  applicationId = '',
} = {}) {
  if (!hasUsableEngagementRecords(cache)) return false;
  const ttl = ttlMs === ENGAGEMENT_CACHE_TTL_MS ? ttlForApplication(applicationId, ttlMs) : ttlMs;
  if (!isEngagementCacheFresh(cache, ttl)) return false;
  const fetchedAt = engagementCacheFetchedAt(cache);
  if (snapshotAt && fetchedAt && snapshotAt > fetchedAt) return false;
  return true;
}

/** Pool has connect() and no release(); a checked-out Client has both. */
function isPgPool(db) {
  return Boolean(
    db
    && typeof db.connect === 'function'
    && typeof db.query === 'function'
    && typeof db.release !== 'function',
  );
}

async function queryWithStatementTimeout(db, sql, params, timeoutMs) {
  if (!isPgPool(db)) {
    return db.query(sql, params);
  }
  const client = await db.connect();
  try {
    await client.query(`SET statement_timeout = '${Number(timeoutMs) || 30000}'`);
    return await client.query(sql, params);
  } finally {
    try {
      await client.query("SET statement_timeout = '30000'");
    } catch {
      /* pool reset is best-effort */
    }
    client.release();
  }
}

async function saveEngagementCache(pool, { environment, applicationId, payload }) {
  const body = {
    fetched_at: payload.fetched_at || new Date().toISOString(),
    snapshot_at: payload.snapshot_at || payload.fetched_at || new Date().toISOString(),
    data_source: payload.data_source || 'live',
    items: payload.items || [],
    totals: payload.totals || {},
    count: Array.isArray(payload.items) ? payload.items.length : 0,
  };
  let previous = null;
  try {
    previous = await loadApplicationEngagementCache(pool, environment, applicationId);
  } catch {
    previous = null;
  }
  if (Array.isArray(payload.records)) {
    body.records = payload.records;
    body.records_schema_version = ENGAGEMENT_RECORDS_SCHEMA_VERSION;
  } else if (Array.isArray(previous?.records) && previous.records.length) {
    // Preserve previously cached live records when a caller omits them.
    body.records = previous.records;
    body.records_schema_version = Number(previous.records_schema_version || 0);
  }

  const previousCount = storedRecordCount(previous);
  const nextCount = storedRecordCount(body);
  if (isPartialStoredRecordReplace(previousCount, nextCount)) {
    console.warn(
      '[engagement-cache] skip overwrite (possible partial live fetch)',
      JSON.stringify({
        application_id: applicationId,
        previous_records: previousCount,
        next_records: nextCount,
      }),
    );
    return {
      ...(previous || body),
      save_skipped: true,
      skip_reason: 'partial_live_fetch',
      previous_records: previousCount,
      next_records: nextCount,
    };
  }

  // Large records JSON (Lead/PM/ITSM) exceeds the default 30s pool statement_timeout.
  // Dashboard GET passes an already-connected Client — never call Client.connect() again.
  await queryWithStatementTimeout(
    pool,
    `UPDATE engagement_reporting.application
     SET source_payload = COALESCE(source_payload, '{}'::jsonb)
         || jsonb_build_object('engagement_cache', $3::jsonb),
         last_seen_at = now()
     WHERE environment = $1 AND application_id = $2 AND is_current = true`,
    [environment, applicationId, JSON.stringify(body)],
    300000,
  );

  return body;
}

async function loadApplicationEngagementCache(pool, environment, applicationId) {
  const sql = `SELECT source_payload
     FROM engagement_reporting.application
     WHERE environment = $1 AND application_id = $2 AND is_current = true
     LIMIT 1`;
  const params = [environment, applicationId];
  // PM/ITSM cache JSON is multi-MB; keep the read off the default 30s pool timeout.
  const { rows } = await queryWithStatementTimeout(pool, sql, params, 120000);
  if (!rows.length) return null;
  return readEngagementCache(rows[0].source_payload);
}

function shapeFetchedMs(shape) {
  if (!shape) return 0;
  const raw = shape.fetched_at || shape.snapshot_at || null;
  if (!raw) return 0;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : 0;
}

function shapeHasRecords(shape) {
  return Boolean(shape && Array.isArray(shape.records) && shape.records.length > 0);
}

/**
 * Prefer engagement_cache when it is usable and at least as fresh as kissflow_mirror.
 * Stale mirror bootstraps (days old) must not hide a live hourly cache.
 */
function preferFresherEngagementShape(cache, mirrorShape, { allowStaleCache = true } = {}) {
  const cacheOk = allowStaleCache
    ? shapeHasRecords(cache)
    : hasUsableEngagementRecords(cache);
  const mirrorOk = shapeHasRecords(mirrorShape);
  if (cacheOk && mirrorOk) {
    return shapeFetchedMs(cache) >= shapeFetchedMs(mirrorShape) ? cache : mirrorShape;
  }
  if (cacheOk) return cache;
  if (mirrorOk) return mirrorShape;
  return null;
}

module.exports = {
  isPgPool,
  ENGAGEMENT_CACHE_TTL_MS,
  ENGAGEMENT_CACHE_ITSM_TTL_MS,
  ENGAGEMENT_RECORDS_SCHEMA_VERSION,
  PARTIAL_RECORD_MIN_PREVIOUS,
  PARTIAL_RECORD_RATIO,
  storedRecordCount,
  isPartialStoredRecordReplace,
  ttlForApplication,
  readEngagementCache,
  cacheAgeMs,
  engagementCacheFetchedAt,
  isEngagementCacheFresh,
  hasUsableEngagementRecords,
  shouldPreferEngagementCache,
  saveEngagementCache,
  loadApplicationEngagementCache,
  shapeFetchedMs,
  preferFresherEngagementShape,
};
