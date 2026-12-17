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

test('in-progress step keeps each assignee deadline', () => {
  const timeline = timelineFromProgress({
    Steps: [
      {
        Name: 'IT Tech Reopen',
        _status: 'InProgress',
        ExpectedAt: '2026-12-18T03:40:50Z',
        AssignedTo: [
          { Name: 'IT Manager Refex' },
          { Name: 'IT Head Refex', ExpectedAt: '2026-12-18T03:40:50Z' },
          { Name: 'ITSM Bot' },
          { Name: 'Bhukkay Naik' },
        ],
      },
      { Name: 'Completed', _status: 'NotStarted', AssignedTo: [{ Name: 'Bhukkay Naik' }] },
    ],
  });
  const reopen = timeline.workflow[0];
  assert.equal(reopen.status, 'In progress');
  assert.equal(reopen.deadline, '2026-12-18T03:40:50.000Z');
  assert.deepEqual(reopen.assignees, ['IT Manager Refex', 'IT Head Refex', 'ITSM Bot', 'Bhukkay Naik']);
  assert.equal(reopen.people[0].deadline, '2026-12-18T03:40:50.000Z');
  assert.equal(reopen.people[3].name, 'Bhukkay Naik');
  assert.equal(timeline.workflow[1].deadline, undefined);
});
