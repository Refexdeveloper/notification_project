'use strict';

/**
 * Stored-record timestamp helpers used by hourly sync and midnight catch-up.
 * Run: node tests/record-timestamp-store.test.js
 */
const assert = require('assert');
const path = require('path');
const { listMigrationFiles } = require('../services/backend-api/src/lib/schemaMigrations');
const {
  timestampsFromDetail,
  mergeTimestamp,
  needsTimestamp,
  selectDetailCandidates,
} = require(path.join(__dirname, '..', 'services/backend-api/src/lib/recordTimestampStore.js'));

const files = listMigrationFiles();
assert.ok(files.some((file) => file.filename === '012-record-timestamps.sql'));

const completed = timestampsFromDetail({
  _id: 'PkTicket1',
  _status: 'Completed',
  _modified_at: '2026-12-29T10:15:00.000Z',
  _completed_at: '2026-12-29T10:10:00.000Z',
}, 'IT_Service_Management_A00');
assert.strictEqual(completed.modified_at, '2026-12-29T10:15:00.000Z');
assert.strictEqual(completed.closed_at, '2026-12-29T10:10:00.000Z');

const closedFromModified = timestampsFromDetail({
  Data: {
    _id: 'PkTicket2',
    _status: 'Closed',
    _modified_at: '2026-12-28T18:00:00.000Z',
  },
}, 'Lead_Trcaker_A00');
assert.strictEqual(closedFromModified.closed_at, '2026-12-28T18:00:00.000Z');

const merged = mergeTimestamp(
  { status: 'closed', modified_at: null, closed_at: null },
  { modified_at: '2026-12-29T09:00:00.000Z', closed_at: '2026-12-29T09:00:00.000Z' },
);
assert.strictEqual(merged.closed_at, '2026-12-29T09:00:00.000Z');

const reopened = mergeTimestamp(
  { status: 'open', modified_at: '2026-12-29T11:00:00.000Z', closed_at: '2026-12-20T11:00:00.000Z' },
  { modified_at: '2026-12-29T11:00:00.000Z', closed_at: '2026-12-20T11:00:00.000Z' },
);
assert.strictEqual(reopened.closed_at, null);

assert.strictEqual(needsTimestamp({ status: 'closed', modified_at: '2026-12-29T09:00:00.000Z', closed_at: null }), true);
assert.strictEqual(needsTimestamp({ status: 'open', modified_at: '2026-12-29T09:00:00.000Z', closed_at: null }), false);

const previousById = new Map([
  ['old-open', { status: 'open' }],
  ['already-closed', { status: 'closed' }],
]);
const selected = selectDetailCandidates(
  [
    { instance_id: 'missing-mod', status: 'open', created_at: '2026-01-01T00:00:00.000Z', modified_at: null },
    { instance_id: 'already-closed', status: 'closed', created_at: '2026-01-01T00:00:00.000Z', modified_at: null, closed_at: null },
    { instance_id: 'old-open', status: 'closed', created_at: '2026-12-29T04:00:00.000Z', modified_at: null, closed_at: null },
    { instance_id: 'fresh-open', status: 'open', created_at: new Date().toISOString(), modified_at: '2026-12-29T08:00:00.000Z' },
  ],
  previousById,
  { limit: 2 },
);
assert.deepStrictEqual(selected.map((row) => row.instance_id), ['old-open', 'already-closed']);

console.log('record-timestamp-store.test.js passed');
