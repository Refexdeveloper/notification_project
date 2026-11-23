'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assigneePeople, closerPeople, visiblePersonName } = require('./count-live-today-kpis.js');

test('Extrovis report assignee name is kept when the system field is empty', () => {
  const people = assigneePeople({
    _current_assigned_to: [],
    Column_7Fn1867jLF: [{
      _id: 'UsAbcd1234',
      Kind: 'User',
      Name: 'Nagesh Boyina',
      Email: 'nagesh.boyina@extrovis.com',
    }],
  }, true);
  assert.equal(people.length, 1);
  assert.equal(people[0].name, 'Nagesh Boyina');
  assert.equal(people[0].email, 'nagesh.boyina@extrovis.com');
  assert.equal(visiblePersonName('UsAbcd1234'), '');
});

test('a Kissflow id is not used as the display name', () => {
  const people = assigneePeople({
    _current_assigned_to: [{ _id: 'UsAbcd1234', Kind: 'User', Name: 'UsAbcd1234', Email: 'jon.hudanich@kavispharma.com' }],
  }, true);
  assert.equal(people[0].name, '');
  assert.equal(people[0].email, 'jon.hudanich@kavispharma.com');
});

test('Refex assignee lookup stays on the system field', () => {
  const people = assigneePeople({
    _current_assigned_to: [{ _id: 'UsRefex01', Kind: 'User', Name: 'Mugesh M', Email: 'mugesh.m@refex.co.in' }],
    Column_7Fn1867jLF: [{ _id: 'UsOther', Kind: 'User', Name: 'Someone Else', Email: 'other@extrovis.com' }],
  }, false);
  assert.equal(people.length, 1);
  assert.equal(people[0].name, 'Mugesh M');
});

test('closed counts use Closed By, not the requester', () => {
  const people = closerPeople({
    _created_by: { _id: 'UsRequester', Name: 'Requester', Email: 'r@extrovis.com' },
    Closed_By: { _id: 'UsAgent', Name: 'Vidhya Kumar', Email: 'vidhya.kumar@kavispharma.com' },
  });
  assert.equal(people.length, 1);
  assert.equal(people[0].name, 'Vidhya Kumar');
});

test('the human IT Tech Support solver wins over ITSM BOT, and IT Helpdesk is not an agent', () => {
  const { solverFromProgress, isNonHumanItsmPerson, isSapTicket } = require('./count-live-today-kpis.js');
  const people = closerPeople({
    Closed_By: { _id: 'SA-bot', Name: 'ITSM BOT', Kind: 'ServiceAccount' },
    'IT Tech Support': [{
      Status: 'Completed',
      ActedBy: [{ _id: 'UsAgent', Name: 'Sakthivel', Kind: 'User' }],
    }],
  });
  assert.equal(people.length, 1);
  assert.equal(people[0].name, 'Sakthivel');
  assert.equal(closerPeople({
    Closed_By: { _id: 'UsDesk', Name: 'IT Helpdesk', Kind: 'User', Email: 'helpdesk@refex.co.in' },
  }).length, 0);
  assert.equal(isNonHumanItsmPerson('IT Helpdesk', 'helpdesk@refex.co.in'), true);
  const fromProgress = solverFromProgress({
    Steps: [{
      Name: 'Extrovis,Refex,',
      _status: 'Completed',
      ActedBy: [{ Name: 'ITSM SA', Kind: 'ServiceAccount' }],
      Process: {
        Steps: [
          { Name: 'IT Tech Support', _status: 'Completed', ActedBy: [{ _id: 'UsR', Name: 'Reginold J', Kind: 'User' }] },
          { Name: 'Employee Feedback', _status: 'Completed', ActedBy: [{ Name: 'ITSM SA', Kind: 'ServiceAccount' }], AssignedTo: [{ Name: 'IT Helpdesk', Kind: 'User' }] },
        ],
      },
    }],
  });
  assert.equal(fromProgress.length, 1);
  assert.equal(fromProgress[0].name, 'Reginold J');
  const techOnly = solverFromProgress({
    Steps: [
      { Name: 'IT Tech', _status: 'Completed', ActedBy: [{ Name: 'porchezhiyan', Kind: 'User' }] },
      { Name: 'IT Tech Support', _status: 'Skipped' },
      { Name: 'IT Tech Reopen', _status: 'Completed', ActedBy: [{ Name: 'ITSM BOT', Kind: 'ServiceAccount' }] },
    ],
  });
  assert.equal(techOnly.length, 1);
  assert.equal(techOnly[0].name, 'porchezhiyan');
  assert.equal(isSapTicket({ 'Column_l8-JThY4eN': 'Yes' }), true);
  assert.equal(isSapTicket({ 'Column_l8-JThY4eN': 'No' }), false);
});
