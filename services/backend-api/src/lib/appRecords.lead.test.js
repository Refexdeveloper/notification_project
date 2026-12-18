'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildLiveRecordRows, stampLeadRowsWithDeadlines } = require('./appRecords');

test('lead rows keep the Kissflow Deadline for the SLA column', () => {
  const rows = buildLiveRecordRows([{
    _id: 'PkLead1',
    _process_id: 'Lead_tracker_1_A00',
    Name: 'LEAD-RMC-0024',
    Website_and_form: 'Refex Mobility',
    Lead_Status: 'Open',
    _status: 'InProgress',
    Deadline: '2026-12-01T10:00:00Z',
    _created_at: '2026-11-20T10:00:00Z',
  }], 'Lead_Trcaker_A00');
  assert.equal(rows[0].expected_at, '2026-12-01T10:00:00.000Z');
  assert.equal(rows[0].website, 'Refex Mobility');
});

test('stamped lead deadlines fill only the matching row', () => {
  const stamped = stampLeadRowsWithDeadlines([
    { id: 'Pk1', expected_at: null, closed_at: null },
    { id: 'Pk2', expected_at: '2026-12-02T00:00:00.000Z', closed_at: null },
  ], new Map([
    ['Pk1', { expected_at: '2026-12-05T00:00:00.000Z', closed_at: null }],
    ['Pk2', { expected_at: '2026-12-09T00:00:00.000Z', closed_at: '2026-12-08T00:00:00.000Z' }],
  ]));
  assert.equal(stamped[0].expected_at, '2026-12-05T00:00:00.000Z');
  assert.equal(stamped[1].expected_at, '2026-12-02T00:00:00.000Z');
  assert.equal(stamped[1].closed_at, '2026-12-08T00:00:00.000Z');
});
