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

test('expense REFEX branch keeps each step, skip, deadline, and delegation', () => {
  const timeline = timelineFromProgress({
    Steps: [
      {
        Name: 'Start',
        NodeType: 'StartEvent',
        _status: 'Completed',
        ActedBy: [{ Name: 'Shobika Nandini' }],
        ActedAt: '2026-12-16T13:25:00Z',
      },
      {
        Name: 'REFEX',
        NodeType: 'Parallel',
        _status: 'InProgress',
        Process: [
          {
            Steps: [
              {
                Name: 'L1 Manager Approval',
                NodeType: 'UserTask',
                _status: 'Completed',
                ActedBy: [{ Name: 'Abdul Aqeel' }],
                ActedAt: '2026-12-17T08:05:00Z',
              },
              { Name: 'HOD', NodeType: 'UserTask', _status: 'Skipped' },
              {
                Name: 'Finance Validation',
                NodeType: 'UserTask',
                _status: 'InProgress',
                ExpectedAt: '2026-12-18T08:05:00Z',
                AssignedTo: [{ Name: 'Subashini R Ravichandran' }],
                DelegatedFrom: [{ Name: 'Sasikumar S' }],
              },
              {
                Name: 'Treasury Manager',
                NodeType: 'UserTask',
                _status: 'NotStarted',
                AssignedTo: [{ Name: 'Manikandan T' }],
              },
              {
                Name: 'Treasury Executive',
                NodeType: 'UserTask',
                _status: 'NotStarted',
                AssignedTo: [{ Name: 'Subashini R Ravichandran' }],
              },
            ],
          },
        ],
      },
      {
        Name: 'Completed',
        NodeType: 'EndEvent',
        _status: 'NotStarted',
        AssignedTo: [{ Name: 'Shobika Nandini' }],
      },
    ],
  });

  assert.deepEqual(timeline.workflow.map((step) => step.name), [
    'Start',
    'L1 Manager Approval',
    'HOD',
    'Finance Validation',
    'Treasury Manager',
    'Treasury Executive',
    'Completed',
  ]);
  assert.equal(timeline.workflow[1].status, 'Completed');
  assert.equal(timeline.workflow[1].assignee, 'Abdul Aqeel');
  assert.equal(timeline.workflow[1].at, '2026-12-17T08:05:00.000Z');
  assert.equal(timeline.workflow[2].status, 'Skipped');
  assert.deepEqual(timeline.workflow[2].assignees, []);
  assert.equal(timeline.workflow[3].status, 'In progress');
  assert.equal(timeline.workflow[3].deadline, '2026-12-18T08:05:00.000Z');
  assert.equal(timeline.workflow[3].note, 'Sasikumar S delegated this item to Subashini R Ravichandran.');
  assert.deepEqual(timeline.workflow[4].assignees, ['Manikandan T']);
  assert.equal(timeline.workflow[4].status, 'Not started');
});

test('expense RMC branch under REFEX keeps each person and status', () => {
  const timeline = timelineFromProgress({
    Steps: [
      {
        Name: 'Start',
        NodeType: 'StartEvent',
        _status: 'Completed',
        ActedBy: [{ Name: 'Yogesh Ashok Kashid' }],
        ActedAt: '2026-12-18T08:05:00Z',
      },
      {
        Name: 'REFEX',
        NodeType: 'Parallel',
        _status: 'InProgress',
        Process: [
          {
            Name: 'RMC',
            NodeType: 'Parallel',
            _status: 'InProgress',
            Steps: [
              {
                Name: 'L1 Manager',
                NodeType: 'UserTask',
                _status: 'InProgress',
                AssignedTo: [{ Name: 'Sachin Jare' }],
              },
              {
                Name: 'Finance Checker',
                NodeType: 'UserTask',
                _status: 'NotStarted',
                AssignedTo: [{ Name: 'Ranjani Natarajan' }],
              },
              {
                Name: 'Finance Validation',
                NodeType: 'UserTask',
                _status: 'NotStarted',
                AssignedTo: [{ Name: 'Lalitha U' }],
              },
              {
                Name: 'Treasury Manager',
                NodeType: 'UserTask',
                _status: 'NotStarted',
                AssignedTo: [{ Name: 'Tapas Das' }],
              },
              {
                Name: 'Treasury Executive',
                NodeType: 'UserTask',
                _status: 'NotStarted',
                AssignedTo: [{ Name: 'Surya M' }],
              },
            ],
          },
        ],
      },
      { Name: 'Completed', NodeType: 'EndEvent', _status: 'NotStarted' },
    ],
  });

  assert.deepEqual(timeline.workflow.map((step) => [step.name, step.status, step.assignee]), [
    ['Start', 'Completed', 'Yogesh Ashok Kashid'],
    ['L1 Manager', 'In progress', 'Sachin Jare'],
    ['Finance Checker', 'Not started', 'Ranjani Natarajan'],
    ['Finance Validation', 'Not started', 'Lalitha U'],
    ['Treasury Manager', 'Not started', 'Tapas Das'],
    ['Treasury Executive', 'Not started', 'Surya M'],
    ['Completed', 'Not started', ''],
  ]);
  assert.equal(timeline.workflow[0].at, '2026-12-18T08:05:00.000Z');
});
