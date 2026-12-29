#!/usr/bin/env node
'use strict';

/**
 * Scheduled send readiness for engagement_cache.
 * Prints JSON and exits 0 when the store can feed a daily report.
 */
const { loadStoredEngagementCache } = require('./load-stored-engagement-cache');

const SCHEMA_MIN = Number(process.env.STORED_REPORT_SCHEMA_MIN || 14);
const MAX_AGE_HOURS = Number(process.env.STORED_REPORT_MAX_AGE_HOURS || 18);

function closedMissing(records) {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  let recentClosed = 0;
  let missing = 0;
  for (const record of records || []) {
    const status = String(record.status || '').toLowerCase();
    if (status !== 'closed' && status !== 'completed') continue;
    const created = record.created_at ? new Date(record.created_at).getTime() : 0;
    if (created && created < cutoff) continue;
    recentClosed += 1;
    if (!record.closed_at && !record.modified_at) missing += 1;
  }
  return { recentClosed, missing };
}

function modifiedMissing(records) {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  let recent = 0;
  let missing = 0;
  for (const record of records || []) {
    const created = record.created_at ? new Date(record.created_at).getTime() : 0;
    if (created && created < cutoff) continue;
    recent += 1;
    if (!record.modified_at) missing += 1;
  }
  return { recent, missing };
}

function evaluateStoredReportReady(cache, { now = Date.now() } = {}) {
  const records = Array.isArray(cache?.records) ? cache.records : [];
  const schema = Number(cache?.records_schema_version || 0);
  const fetchedAt = cache?.fetched_at || cache?.snapshot_at || null;
  const ageMs = fetchedAt ? now - new Date(fetchedAt).getTime() : Number.POSITIVE_INFINITY;
  const stamps = closedMissing(records);
  const modified = modifiedMissing(records);
  const missingLimit = Math.max(5, Math.ceil(stamps.recentClosed * 0.1));
  const modifiedLimit = Math.max(5, Math.ceil(modified.recent * 0.1));
  if (!records.length) return { ready: false, reason: 'records_missing', records: 0 };
  if (schema < SCHEMA_MIN) return { ready: false, reason: 'schema_outdated', records: records.length, schema };
  if (!Number.isFinite(ageMs) || ageMs > MAX_AGE_HOURS * 60 * 60 * 1000) {
    return { ready: false, reason: 'cache_stale', records: records.length, fetched_at: fetchedAt };
  }
  if (stamps.missing > missingLimit) {
    return {
      ready: false,
      reason: 'timestamps_missing',
      records: records.length,
      closed_missing: stamps.missing,
      recent_closed: stamps.recentClosed,
    };
  }
  if (modified.missing > modifiedLimit) {
    return {
      ready: false,
      reason: 'modified_at_missing',
      records: records.length,
      modified_missing: modified.missing,
      recent_records: modified.recent,
    };
  }
  return {
    ready: true,
    reason: null,
    records: records.length,
    schema,
    fetched_at: fetchedAt,
    timestamp_enriched_at: cache?.timestamp_enriched_at || null,
    closed_missing: stamps.missing,
    modified_missing: modified.missing,
  };
}

function main() {
  const applicationId = process.env.APPLICATION_ID || '';
  const cache = loadStoredEngagementCache(applicationId);
  const result = evaluateStoredReportReady(cache);
  process.stdout.write(JSON.stringify(result));
  process.exit(result.ready ? 0 : 1);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stdout.write(JSON.stringify({ ready: false, reason: err.message || String(err) }));
    process.exit(1);
  }
}

module.exports = { evaluateStoredReportReady, closedMissing, modifiedMissing };
