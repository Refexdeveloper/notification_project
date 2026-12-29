'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readScheduledReportTotal } = require('../services/engagement-pipeline/scripts/read-scheduled-report-total');

test('reads ITSM All Tickets as the report total', () => {
  const html = `
    <div style="font-size:18px;">0</div>
    <div style="font-size:10px;">All Tickets</div>
    <div>12</div>
    <div>Total Users</div>
  `;
  const result = readScheduledReportTotal(html);
  assert.equal(result.ok, true);
  assert.equal(result.total, 0);
});

test('PM total is projects plus tasks plus sub-tasks', () => {
  const html = `
    <div>0</div><div>Total Projects</div>
    <div>0</div><div>Total Tasks</div>
    <div>0</div><div>Total Sub-tasks</div>
  `;
  const result = readScheduledReportTotal(html);
  assert.equal(result.total, 0);
});

test('PM with tasks is not empty', () => {
  const html = `
    <div>0</div><div>Total Projects</div>
    <div>4</div><div>Total Tasks</div>
    <div>1</div><div>Total Sub-tasks</div>
  `;
  assert.equal(readScheduledReportTotal(html).total, 5);
});

test('unreadable HTML is not treated as zero', () => {
  const result = readScheduledReportTotal('<p>no totals</p>');
  assert.equal(result.ok, false);
  assert.equal(result.total, null);
});
