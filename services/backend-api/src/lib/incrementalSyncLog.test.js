'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mapOutcome } = require('./incrementalSyncLog');

test('completed and skipped-clean count as success', () => {
  assert.equal(mapOutcome('COMPLETED', {}).outcome, 'success');
  assert.equal(mapOutcome('SKIPPED_CLEAN', {}).outcome, 'success');
});

test('failed status keeps the stored reason', () => {
  const mapped = mapOutcome('FAILED', { errorMessage: 'Kissflow HTTP 400' });
  assert.equal(mapped.outcome, 'failed');
  assert.equal(mapped.reason, 'Kissflow HTTP 400');
});

test('stale in-progress sync is reported as failed', () => {
  const mapped = mapOutcome('IN_PROGRESS', {
    startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    evidence: { reason: 'delta_items:260' },
    staleLabel: 'Mail pre-sync started but never finished.',
  });
  assert.equal(mapped.outcome, 'failed');
  assert.match(mapped.reason, /never finished/);
  assert.match(mapped.reason, /delta_items:260/);
});
