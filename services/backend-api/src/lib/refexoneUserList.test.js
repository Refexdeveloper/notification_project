'use strict';

const assert = require('assert');
const {
  formatUniqueId,
  nextUniqueId,
  planUserListImport,
} = require('./refexoneUserList');

assert.strictEqual(formatUniqueId(1), 'ID00001');
assert.strictEqual(nextUniqueId(['ID00001', 'ID02385', 'XX']), 'ID02386');

const plan = planUserListImport(
  [
    { email: 'keep@refex.co.in', adrenalin_employee_id: 'E1', name: 'Keep User', status: 'active' },
    { email: 'new@refex.co.in', adrenalin_employee_id: 'E2', name: 'New User', status: 'active' },
    { name: 'No identity' },
  ],
  [
    { _id: 'row-1', Name: 'ID00007', Email_1: 'keep@refex.co.in', Employee_ID_1: 'E1' },
  ],
);

assert.strictEqual(plan.updates.length, 1);
assert.strictEqual(plan.updates[0]._id, 'row-1');
assert.strictEqual(plan.updates[0].Name, 'ID00007');
assert.strictEqual(plan.creates.length, 1);
assert.strictEqual(plan.creates[0].Name, 'ID00008');
assert.ok(plan.creates[0]._id);
assert.notStrictEqual(plan.creates[0]._id, 'row-1');
assert.strictEqual(plan.creates[0].Email_1, 'new@refex.co.in');
assert.ok(!('Assigned_Apps_1' in plan.creates[0]));
assert.strictEqual(plan.creates[0].Work_Mobile_1, '');
assert.strictEqual(plan.creates[0].Grade_1, '');
assert.strictEqual(plan.creates[0].Full_Name_1, 'New User');
assert.strictEqual(plan.skipped.length, 1);

const graded = planUserListImport(
  [{ email: 'grade@refex.co.in', grade: 'P1' }],
  [],
);
assert.strictEqual(graded.creates[0].Grade_1, 'P1');

const numbered = planUserListImport(
  [{ email: 'num@refex.co.in', work_mobile: '9876543210', employee_pincode: '600001' }],
  [],
);
assert.strictEqual(numbered.creates[0].Work_Mobile_1, '9876543210');
assert.strictEqual(numbered.creates[0].Pincode_1, '600001');
assert.strictEqual(typeof numbered.creates[0].Work_Mobile_1, 'string');
assert.strictEqual(typeof numbered.creates[0].Pincode_1, 'string');

console.log('refexoneUserList.test.js ok');
