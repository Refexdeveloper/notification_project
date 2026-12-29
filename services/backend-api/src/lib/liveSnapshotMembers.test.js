'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isStatementTimeout,
  cacheItemsAsSnapshotRows,
  loadLiveSnapshotMembers,
} = require('./liveSnapshotMembers');

test('statement timeout errors are recognized', () => {
  assert.equal(isStatementTimeout({ code: '57014', message: 'canceling statement due to statement timeout' }), true);
  assert.equal(isStatementTimeout({ message: 'Kissflow HTTP 400' }), false);
});

test('cached engagement users keep last sign-in overlay fields', () => {
  const rows = cacheItemsAsSnapshotRows({
    items: [
      { user_id: 'u1', user_name: 'Ada', last_sign_in: '2026-12-29T10:00:00.000Z', has_app_role: true },
      { user_name: 'missing-id' },
    ],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user_id, 'u1');
  assert.equal(rows[0].last_sign_in, '2026-12-29T10:00:00.000Z');
  assert.equal(rows[0].has_app_role, true);
});

test('store refresh skips the heavy snapshot SQL and uses cached users', async () => {
  const pool = {
    query: async () => {
      throw new Error('snapshot SQL should not run');
    },
  };
  const original = require('./engagementCache').loadApplicationEngagementCache;
  require('./engagementCache').loadApplicationEngagementCache = async () => ({
    items: [{ user_id: 'pm-1', last_sign_in: '2026-12-29T08:00:00.000Z' }],
  });
  try {
    const result = await loadLiveSnapshotMembers(pool, 'production', 'Project_Management_Tracker_A00', {
      skipSnapshotEngagement: true,
    });
    assert.equal(result.source, 'engagement_cache');
    assert.equal(result.skipped, true);
    assert.equal(result.rows[0].user_id, 'pm-1');
  } finally {
    require('./engagementCache').loadApplicationEngagementCache = original;
  }
});

test('snapshot timeout falls back to cached users instead of failing the store', async () => {
  const pool = {
    query: async () => {
      const err = new Error('canceling statement due to statement timeout');
      err.code = '57014';
      throw err;
    },
  };
  const original = require('./engagementCache').loadApplicationEngagementCache;
  require('./engagementCache').loadApplicationEngagementCache = async () => ({
    items: [{ user_id: 'pm-2', ever_logged_in: true }],
  });
  try {
    const result = await loadLiveSnapshotMembers(pool, 'production', 'Project_Management_Tracker_A00');
    assert.equal(result.source, 'engagement_cache');
    assert.equal(result.skip_reason, 'snapshot_query_failed');
    assert.equal(result.rows[0].user_id, 'pm-2');
  } finally {
    require('./engagementCache').loadApplicationEngagementCache = original;
  }
});
