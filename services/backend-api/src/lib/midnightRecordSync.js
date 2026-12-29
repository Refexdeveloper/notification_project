'use strict';

const { getPool } = require('./db');
const { fetchLiveAppMetrics } = require('./kissflowLiveMetrics');
const { catchUpRecordTimestamps } = require('./recordTimestampStore');
const { persistMidnightRecordSyncLog } = require('./incrementalSyncLog');

/**
 * Midnight full sync: refresh every Kissflow app list into engagement_cache,
 * then fill closed/modified timestamps. Scheduled mail reads this store.
 */
const MIDNIGHT_LIST_BUDGET_MS = Math.max(60_000, Number(process.env.MIDNIGHT_LIST_BUDGET_MS || 18 * 60 * 1000));

async function runMidnightRecordSync({ environment = 'production', applicationId = null, mode = 'midnight_full_sync' } = {}) {
  const pool = getPool();
  const params = [environment];
  let sql = `SELECT application_id, application_name
             FROM engagement_reporting.application
             WHERE environment = $1 AND is_current = true`;
  if (applicationId) {
    params.push(applicationId);
    sql += ' AND application_id = $2';
  }
  sql += ' ORDER BY application_name';
  const { rows } = await pool.query(sql, params);
  const refreshed = [];
  const listDeadlineMs = Date.now() + MIDNIGHT_LIST_BUDGET_MS;
  for (const row of rows) {
    if (String(row.application_id) === 'Procurement_to_Pay_A00') {
      refreshed.push({ application_id: row.application_id, skipped: true, reason: 'p2p' });
      continue;
    }
    if (Date.now() > listDeadlineMs) {
      refreshed.push({ application_id: row.application_id, skipped: true, reason: 'list_budget_exhausted' });
      continue;
    }
    try {
      const live = await fetchLiveAppMetrics(environment, row.application_id, {
        persistCache: true,
        skipSnapshotEngagement: true,
      });
      refreshed.push({
        application_id: row.application_id,
        skipped: false,
        item_count: live.item_count,
        fetched_at: live.fetched_at,
        cache_persist_skipped: Boolean(live.cache_persist_skipped),
        cache_persist_skip_reason: live.cache_persist_skip_reason || null,
      });
    } catch (err) {
      refreshed.push({
        application_id: row.application_id,
        skipped: false,
        error: err.message || String(err),
      });
    }
  }
  const timestamps = await catchUpRecordTimestamps({ environment, applicationId });
  const result = {
    environment,
    mode,
    refreshed,
    timestamps,
  };
  try {
    await persistMidnightRecordSyncLog(pool, result);
  } catch (err) {
    console.warn('[midnight-record-sync] log persist failed:', err.message || err);
  }
  const missed = refreshed.filter((row) => row.error || row.reason === 'list_budget_exhausted' || row.cache_persist_skipped);
  if (missed.length) {
    console.error('[midnight-record-sync] missed apps:', missed.map((row) => row.application_id).join(', '));
  }
  return result;
}

module.exports = { runMidnightRecordSync };
