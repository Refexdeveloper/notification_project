'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyPmSla, buildPmSlaReport, ownerGroupKey } = require('./pmSla');

const now = Date.parse('2026-11-17T06:00:00Z');

function task(extra) {
  return { process_id: 'Project_Sub_Task_A01', status: 'open', ...extra };
}

test('due today (midnight UTC) is not breached', () => {
  const cls = classifyPmSla(task({ expected_at: '2026-11-17T00:00:00Z' }), now);
  assert.equal(cls.reason, 'due_today');
  assert.equal(cls.label, 'Due today');
});

test('open task due yesterday is breached', () => {
  const cls = classifyPmSla(task({ expected_at: '2026-11-16T00:00:00Z' }), now);
  assert.equal(cls.reason, 'open_past');
  assert.equal(cls.label, 'Breached');
});

test('completed late when closed date is after the due date', () => {
  const cls = classifyPmSla(task({
    status: 'closed',
    expected_at: '2026-11-01T00:00:00Z',
    closed_at: '2026-11-10T00:00:00Z',
  }), now);
  assert.equal(cls.reason, 'closed_late');
  assert.equal(cls.label, 'Completed late');
});

test('completed on time when the IST completion date is the due date', () => {
  const cls = classifyPmSla(task({
    status: 'closed',
    expected_at: '2026-11-10T00:00:00Z',
    closed_at: '2026-11-10T10:00:00Z',
  }), now);
  assert.equal(cls.reason, 'closed_on_time');
  assert.equal(cls.label, 'Completed on time');
});

test('completion after 18:30 UTC is the next IST date and counts as late', () => {
  const cls = classifyPmSla(task({
    status: 'closed',
    expected_at: '2026-11-10T00:00:00Z',
    closed_at: '2026-11-10T18:30:00Z',
  }), now);
  assert.equal(cls.reason, 'closed_late');
});

test('rejected is excluded', () => {
  const cls = classifyPmSla(task({
    status: 'rejected',
    expected_at: '2026-11-01T00:00:00Z',
  }), now);
  assert.equal(cls.reason, 'rejected');
  assert.equal(cls.label, '');
});

test('open task with no due date is excluded from breached', () => {
  const cls = classifyPmSla(task({}), now);
  assert.equal(cls.reason, 'no_due_date');
  assert.equal(cls.label, 'No due date');
});

test('IST midnight edge: due date stored as UTC midnight is still today in Kolkata', () => {
  const report = buildPmSlaReport([
    task({ id: '1', expected_at: '2026-11-17T00:00:00Z', project_id: 'P1' }),
    task({ id: '2', expected_at: '2026-11-16T00:00:00Z', project_id: 'P1', assigned_to: 'BOT' }),
  ], { nowMs: now });
  assert.equal(report.tasks.due_today, 1);
  assert.equal(report.tasks.breached_open, 1);
  assert.equal(report.tasks.breached_total, 1);
  assert.equal(report.tasks.bot_assigned, 1);
  assert.equal(report.projects.overdue, 1);
  const excluded = buildPmSlaReport([
    task({ expected_at: '2026-11-16T00:00:00Z', assigned_to: 'BOT', subject: 'Postman Task' }),
    task({ expected_at: '2026-11-16T00:00:00Z', assigned_to: 'Sakthivel', project_id: 'P2' }),
  ], { nowMs: now, excludeBot: true });
  assert.equal(excluded.tasks.breached_open, 1);
  assert.equal(excluded.tasks.excluded, 1);
  assert.equal(excluded.late_note, 'Late completions not tracked (completion date not synced)');
});

test('owner names group case-insensitively', () => {
  assert.equal(ownerGroupKey('sakthivel'), ownerGroupKey('Sakthivel'));
});
