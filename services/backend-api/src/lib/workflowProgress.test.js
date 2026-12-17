'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { timelineFromProgress } = require('./workflowProgress');

test('solar progress keeps each step person, status, and time', () => {
  const timeline = timelineFromProgress({
    Steps: [
      {
        Name: 'Start',
        _status: 'Completed',
        ActedBy: [{ Name: 'Chinna A' }],
        ActedAt: '2026-12-10T06:45:00Z',
      },
      {
        Name: 'HO Review',
        _status: 'Completed',
        ActedBy: [{ Name: 'Santhana Bharani' }],
        ActedAt: '2026-12-10T06:57:00Z',
      },
      {
        Name: 'HO Confirmation',
        _status: 'Completed',
        ActedBy: [{ Name: 'Jones T' }],
        ActedAt: '2026-12-10T09:35:00Z',
      },
      {
        Name: 'VP Approval',
        _status: 'Completed',
        ActedBy: [{ Name: 'Santhana Bharani' }],
        ActedAt: '2026-12-11T09:55:00Z',
      },
      {
        Name: 'Finance Validation',
        _status: 'InProgress',
        AssignedTo: [
          { Name: 'Finance Team', Kind: 'Group' },
          { Name: 'Santhana Bharani', Kind: 'User' },
        ],
      },
      {
        Name: 'Finance Processing',
        _status: 'NotStarted',
        AssignedTo: [{ Name: 'Finance Team', Kind: 'Group' }],
      },
      { Name: 'Join', NodeType: 'ParallelGateway', Steps: [{ Name: 'Hidden child', _status: 'NotStarted' }] },
    ],
  });

  assert.deepEqual(timeline.workflow.map((step) => step.name), [
    'Start',
    'HO Review',
    'HO Confirmation',
    'VP Approval',
    'Finance Validation',
    'Finance Processing',
    'Hidden child',
  ]);
  assert.equal(timeline.workflow[0].assignee, 'Chinna A');
  assert.equal(timeline.workflow[0].at, '2026-12-10T06:45:00.000Z');
  assert.equal(timeline.workflow[2].assignee, 'Jones T');
  assert.deepEqual(timeline.workflow[4].assignees, ['Finance Team', 'Santhana Bharani']);
  assert.equal(timeline.workflow[4].status, 'In progress');
  assert.equal(timeline.workflow[4].at, undefined);
  assert.deepEqual(timeline.workflow[5].assignees, ['Finance Team']);
  assert.equal(timeline.workflow[5].status, 'Not started');
});
