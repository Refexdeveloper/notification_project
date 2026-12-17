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

// Same email twice in RefexOne → one Kissflow row; keep the active record with an employee id.
const dup = planUserListImport(
  [
    { email: 'Dup@Refex.co.in', name: 'Dup Old', status: 'inactive', hr_synced_at: '2026-09-01T00:00:00Z' },
    { email: 'dup@refex.co.in', name: 'Dup Good', status: 'active', adrenalin_employee_id: 'E9', hr_synced_at: '2026-12-01T00:00:00Z' },
    { email: 'dup@refex.co.in', name: 'Dup Newest No Id', status: 'active', hr_synced_at: '2026-12-17T00:00:00Z' },
    { email: 'solo@refex.co.in', name: 'Solo', status: 'active' },
  ],
  [],
);
assert.strictEqual(dup.creates.length, 2);
assert.strictEqual(dup.duplicatesRemoved.length, 2);
const dupRow = dup.creates.find((row) => row.Email_1.toLowerCase() === 'dup@refex.co.in');
assert.strictEqual(dupRow.Full_Name_1, 'Dup Good');
assert.strictEqual(dupRow.Employee_ID_1, 'E9');

// Same email twice and already in Kissflow → one update, not two updates of the same row.
const dupExisting = planUserListImport(
  [
    { email: 'twice@refex.co.in', name: 'Twice A', status: 'active', adrenalin_employee_id: 'E5' },
    { email: 'twice@refex.co.in', name: 'Twice B', status: 'active', adrenalin_employee_id: 'E5' },
  ],
  [
    { _id: 'r1', Name: 'ID00002', Email_1: 'twice@refex.co.in' },
    { _id: 'r2', Name: 'ID00003', Email_1: 'twice@refex.co.in' },
  ],
);
assert.strictEqual(dupExisting.updates.length, 1);
assert.strictEqual(dupExisting.updates[0]._id, 'r1');
assert.strictEqual(dupExisting.creates.length, 0);
assert.strictEqual(dupExisting.kissflowDuplicateRows, 1);

console.log('refexoneUserList.test.js ok');
