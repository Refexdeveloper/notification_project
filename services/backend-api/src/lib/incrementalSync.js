'use strict';

const { getPool } = require('./db');
const { persistHourlyIncrementalSyncLog } = require('./incrementalSyncLog');
const { syncAllProcessFields } = require('./fieldSyncService');
const { fetchLiveAppMetrics } = require('./kissflowLiveMetrics');
const { enrichCachedApplicationTimestamps } = require('./recordTimestampStore');
const { mirrorEnabled, mirrorFreshness } = require('./mirrorStore');
const {
  ENGAGEMENT_CACHE_TTL_MS,
  ENGAGEMENT_RECORDS_SCHEMA_VERSION,
  isEngagementCacheFresh,
  loadApplicationEngagementCache,
  ttlForApplication,
  hasUsableEngagementRecords,
} = require('./engagementCache');

/** Mirror more than this behind engagement_cache → force live refresh (and live upsert). */
const MIRROR_CATCHUP_LAG_MS = Number(process.env.MIRROR_CATCHUP_LAG_MS || 2 * 60 * 1000);

/** Weekdays Mon–Fri, hours 9–18 inclusive, Asia/Kolkata. */
function isWeekdayBusinessHoursIst(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
  const hourRaw = parts.find((p) => p.type === 'hour')?.value || '0';
  const hour = Number(hourRaw === '24' ? '0' : hourRaw);
  const isWeekday = weekday !== 'Sat' && weekday !== 'Sun';
  return isWeekday && hour >= 9 && hour <= 18;
}

/**
 * Hourly incremental sync for all current apps:
 * - Field discovery: in-progress + newly modified items only (ignore completed bulk)
 * - Engagement cache: refresh when older than TTL (related users only)
 */
async function runIncrementalSyncAll({
  environment = 'production',
  refreshEngagement = true,
  force = false,
} = {}) {
  if (!force && !isWeekdayBusinessHoursIst()) {
    return {
      environment,
      synced_at: new Date().toISOString(),
      application_count: 0,
      cache_ttl_ms: ENGAGEMENT_CACHE_TTL_MS,
      mode: 'in_progress_and_newly_modified',
      skipped: true,
      skip_reason: 'outside_weekday_business_hours_ist',
      window: 'Mon–Fri 09:00–18:00 Asia/Kolkata',
      results: [],
    };
  }

  const pool = getPool();
  const { rows: apps } = await pool.query(
    `SELECT application_id, application_name
     FROM engagement_reporting.application
     WHERE environment = $1 AND is_current = true
     ORDER BY application_name`,
    [environment],
  );

  const results = [];
  const concurrency = Math.max(1, Number(process.env.INCREMENTAL_SYNC_CONCURRENCY || 2));

  async function syncOneApp(app) {
    const entry = {
      application_id: app.application_id,
      application_name: app.application_name,
      field_sync: [],
      engagement: null,
      engagement_skipped: false,
      errors: [],
    };

    try {
      entry.field_sync = await syncAllProcessFields(pool, {
        environment,
        applicationId: app.application_id,
        options: {
          incremental: true,
          inProgressOnly: true,
          pageSize: 500,
        },
      });
    } catch (err) {
      entry.errors.push({ stage: 'field_sync', message: err.message, code: err.code });
    }

    if (refreshEngagement) {
      try {
        const cached = await loadApplicationEngagementCache(pool, environment, app.application_id);
        const ttlMs = ttlForApplication(app.application_id, ENGAGEMENT_CACHE_TTL_MS);
        const schemaOk = Number(cached?.records_schema_version || 0) >= ENGAGEMENT_RECORDS_SCHEMA_VERSION;
        const recordsOk = hasUsableEngagementRecords(cached);
        const cacheAgeMs = cached?.fetched_at ? Date.now() - new Date(cached.fetched_at).getTime() : Number.POSITIVE_INFINITY;
        const hourlyRecordMaxAgeMs = Number(process.env.HOURLY_RECORD_MAX_AGE_MS || 40 * 60 * 1000);
        const cacheFresh = isEngagementCacheFresh(cached, ttlMs) && schemaOk && recordsOk
          && cacheAgeMs < hourlyRecordMaxAgeMs;

        let mirrorBehind = false;
        let mirrorMeta = null;
        if (mirrorEnabled()) {
          try {
            mirrorMeta = await mirrorFreshness(pool, environment, app.application_id);
            const cacheMs = cached?.fetched_at ? new Date(cached.fetched_at).getTime() : 0;
            const mirrorMs = mirrorMeta?.synced_at ? new Date(mirrorMeta.synced_at).getTime() : 0;
            const cacheCount = Array.isArray(cached?.records) ? cached.records.length : 0;
            const mirrorCount = Number(mirrorMeta?.count || 0);
            mirrorBehind = Boolean(
              cacheMs
              && (
                !mirrorMs
                || mirrorMs + MIRROR_CATCHUP_LAG_MS < cacheMs
                || (cacheCount > 0 && mirrorCount === 0)
                || (cacheCount > 50 && Math.abs(mirrorCount - cacheCount) > Math.max(50, Math.floor(cacheCount * 0.1)))
              ),
            );
          } catch {
            /* mirror probe optional */
          }
        }

        if (cacheFresh && !mirrorBehind) {
          entry.engagement_skipped = true;
          entry.engagement = {
            skipped: true,
            reason: 'cache_fresh',
            fetched_at: cached.fetched_at,
            user_count: cached.items?.length || 0,
            mirror_count: mirrorMeta?.count || 0,
            mirror_synced_at: mirrorMeta?.synced_at || null,
          };
          if (app.application_id !== 'Procurement_to_Pay_A00') {
            try {
              entry.timestamps = await enrichCachedApplicationTimestamps({
                environment,
                applicationId: app.application_id,
                mode: 'hourly',
              });
            } catch (err) {
              entry.errors.push({ stage: 'timestamps', message: err.message, code: err.code });
            }
          }
        } else {
          const live = await fetchLiveAppMetrics(environment, app.application_id, {
            persistCache: true,
            skipSnapshotEngagement: true,
          });
          entry.engagement = {
            skipped: false,
            user_count: live.live_user_count,
            item_count: live.item_count,
            open_tickets: live.metrics?.open_tickets,
            closed_tickets: live.metrics?.closed_tickets,
            fetched_at: live.fetched_at,
            cache_persist_skipped: Boolean(live.cache_persist_skipped),
            refreshed_reason: mirrorBehind
              ? 'mirror_behind_cache'
              : (!schemaOk
                ? 'records_schema_outdated'
                : (!recordsOk ? 'records_missing' : 'cache_stale')),
          };
          if (live.cache_persist_skipped) {
            entry.errors.push({
              stage: 'engagement',
              message: live.cache_persist_skip_reason || 'partial_live_fetch',
              code: 'PARTIAL_LIVE_FETCH',
            });
          }
        }
      } catch (err) {
        entry.errors.push({ stage: 'engagement', message: err.message, code: err.code });
      }
    }

    return entry;
  }

  for (let i = 0; i < apps.length; i += concurrency) {
    const batch = apps.slice(i, i + concurrency);
    const batchResults = await Promise.all(batch.map((app) => syncOneApp(app)));
    results.push(...batchResults);
  }

  const summary = {
    environment,
    synced_at: new Date().toISOString(),
    application_count: apps.length,
    cache_ttl_ms: ENGAGEMENT_CACHE_TTL_MS,
    mode: 'in_progress_and_newly_modified',
    results,
  };

  try {
    await persistHourlyIncrementalSyncLog(pool, summary);
  } catch (err) {
    console.warn('[incremental-sync] log persist failed:', err.message || err);
  }

  const missed = results.filter((app) => (app.errors || []).some((err) => err.stage === 'engagement'));
  if (missed.length) {
    console.error('[incremental-sync] missed hourly store:', missed.map((app) => app.application_id).join(', '));
  }

  return summary;
}

module.exports = {
  runIncrementalSyncAll,
  isWeekdayBusinessHoursIst,
};
