'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isTaskSlaBreached } = require('./count-pm-portfolio-kpis');

const now = Date.parse('2026-11-17T06:00:00Z');

test('open task past End_Date is SLA breached', () => {
  assert.equal(isTaskSlaBreached({
    _status: 'InProgress',
    End_Date: '2026-11-01T00:00:00Z',
  }, now), true);
});

test('completed task past End_Date without a completion date is not SLA breached', () => {
  assert.equal(isTaskSlaBreached({
    _status: 'Completed',
    End_Date: '2026-11-01',
  }, now), false);
});

test('completed after the due date is SLA breached', () => {
  assert.equal(isTaskSlaBreached({
    _status: 'Completed',
    End_Date: '2026-11-01T00:00:00Z',
    _completed_at: '2026-11-10T00:00:00Z',
  }, now), true);
});

test('open task due today UTC midnight is not SLA breached', () => {
  assert.equal(isTaskSlaBreached({
    _status: 'InProgress',
    End_Date: '2026-11-17T00:00:00Z',
  }, now), false);
});

test('open task with a future End_Date is not SLA breached', () => {
  assert.equal(isTaskSlaBreached({
    _status: 'InProgress',
    End_Date: { v: '2026-12-01T00:00:00Z' },
  }, now), false);
});

test('open task with no End_Date is not SLA breached', () => {
  assert.equal(isTaskSlaBreached({ _status: 'InProgress' }, now), false);
});
