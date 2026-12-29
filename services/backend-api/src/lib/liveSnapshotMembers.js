'use strict';

const { APP_ENGAGEMENT_QUERY } = require('./engagementSummary');

function isStatementTimeout(err) {
  const code = String(err && err.code || '');
  const msg = String(err && err.message || '');
  return code === '57014' || /statement timeout|canceling statement/i.test(msg);
}

function cacheItemsAsSnapshotRows(cache) {
  const items = Array.isArray(cache?.items) ? cache.items : [];
  return items
    .map((row) => ({
      user_id: row.user_id,
      user_name: row.user_name || null,
      email: row.email || null,
      last_sign_in: row.last_sign_in || null,
      ever_logged_in: Boolean(row.ever_logged_in || row.last_sign_in),
      has_app_role: Boolean(row.has_app_role),
    }))
    .filter((row) => row.user_id);
}

/**
 * Snapshot user/assignment SQL is only a last_sign_in overlay for live refresh.
 * On large apps (PM history is hundreds of thousands of item rows) it can hit
 * the 30s pool statement_timeout and abort the hourly/midnight store write.
 */
async function loadLiveSnapshotMembers(pool, environment, applicationId, {
  skipSnapshotEngagement = false,
} = {}) {
  if (!skipSnapshotEngagement) {
    try {
      const result = await pool.query(APP_ENGAGEMENT_QUERY, [environment, applicationId]);
      return {
        rows: result.rows || [],
        source: 'snapshot',
        skipped: false,
      };
    } catch (err) {
      console.warn(
        '[live-metrics] snapshot engagement query skipped:',
        applicationId,
        err.message || err,
      );
    }
  }

  try {
    const { loadApplicationEngagementCache } = require('./engagementCache');
    const cache = await loadApplicationEngagementCache(pool, environment, applicationId);
    return {
      rows: cacheItemsAsSnapshotRows(cache),
      source: 'engagement_cache',
      skipped: true,
      skip_reason: skipSnapshotEngagement ? 'store_refresh' : 'snapshot_query_failed',
    };
  } catch (err) {
    console.warn(
      '[live-metrics] cached engagement users unavailable:',
      applicationId,
      err.message || err,
    );
    return {
      rows: [],
      source: 'none',
      skipped: true,
      skip_reason: 'cache_unavailable',
    };
  }
}

module.exports = {
  isStatementTimeout,
  cacheItemsAsSnapshotRows,
  loadLiveSnapshotMembers,
};
