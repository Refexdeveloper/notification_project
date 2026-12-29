'use strict';

/**
 * Partial live fetches must not replace already stored engagement records.
 * Run: node tests/stored-record-guard.test.js
 */
const assert = require('assert');
const path = require('path');
const {
  isPartialStoredRecordReplace,
  storedRecordCount,
} = require(path.join(__dirname, '..', 'services/backend-api/src/lib/engagementCache.js'));

assert.strictEqual(storedRecordCount(null), 0);
assert.strictEqual(storedRecordCount({ records: [{ id: 1 }, { id: 2 }] }), 2);
assert.strictEqual(storedRecordCount([{ id: 1 }]), 1);

assert.strictEqual(isPartialStoredRecordReplace(0, 0), false);
assert.strictEqual(isPartialStoredRecordReplace(10, 1), false);
assert.strictEqual(isPartialStoredRecordReplace(100, 100), false);
assert.strictEqual(isPartialStoredRecordReplace(100, 110), false);
assert.strictEqual(isPartialStoredRecordReplace(100, 85), false);
assert.strictEqual(isPartialStoredRecordReplace(100, 84), true);
assert.strictEqual(isPartialStoredRecordReplace(100, 0), true);
assert.strictEqual(isPartialStoredRecordReplace(21, 17), false);
assert.strictEqual(isPartialStoredRecordReplace(21, 16), true);

console.log('stored-record-guard.test.js passed');
