'use strict';

const assert = require('assert');
const { buildAccessInventory, scopeInventory, extractAppRoles } = require('./accessInventoryBuild');

const apps = [
  { applicationId: 'App_Finance', applicationName: 'Finance' },
  { applicationId: 'App_PM', applicationName: 'Project Management' },
];

const built = buildAccessInventory({
  apps,
  groupNames: ['Finance_Admin'],
  users: [
    {
      userId: 'U1',
      name: 'Asha',
      email: 'asha@refex.co.in',
      status: 'Active',
      accountRole: 'User',
      groups: [],
      appRoles: [
        {
          id: 'Ro1',
          name: 'Admin',
          applicationId: 'App_Finance',
          applicationName: 'Finance',
        },
      ],
    },
    {
      userId: 'U2',
      name: 'Inactive',
      email: 'inactive@refex.co.in',
      status: 'InActive',
      accountRole: 'Super Admin',
      groups: ['Finance_Admin'],
      appRoles: [
        { id: 'Ro1', name: 'Admin', applicationId: 'App_Finance', applicationName: 'Finance' },
      ],
    },
    {
      userId: 'U3',
      name: 'No Role',
      email: 'norole@refex.co.in',
      status: 'Active',
      accountRole: 'IAM Admin',
      groups: [],
      appRoles: [],
    },
  ],
});

assert.strictEqual(built.summary.activatedUsers, 2);
assert.strictEqual(built.summary.rolesObserved, 1);
assert.ok(built.users.some((row) => row.email === 'asha@refex.co.in' && row.application === 'Finance'));
assert.ok(!built.users.some((row) => row.email === 'inactive@refex.co.in'));
assert.ok(built.users.some((row) => row.email === 'norole@refex.co.in' && row.applicationRole === '— (unverified)'));
assert.ok(!built.users.some((row) => row.email === 'norole@refex.co.in' && row.application === 'Project Management'));

const finance = built.segregation.find((row) => row.application === 'Finance');
const pm = built.segregation.find((row) => row.application === 'Project Management');
assert.strictEqual(finance.usersWithVerifiedRole, 1);
assert.strictEqual(pm.usersWithVerifiedRole, 0);

const rec = built.recommendations.find((row) => row.application === 'Finance' && row.role === 'Admin');
assert.strictEqual(rec.recommendedGroup, 'Finance_Admin');
assert.strictEqual(rec.isNewGroup, false);
assert.ok(built.mappings.some((row) => row.email === 'asha@refex.co.in' && row.alreadyInGroup === false));

const scoped = scopeInventory(built, { applicationId: 'App_PM' });
assert.strictEqual(scoped.summary.rolesObserved, 0);
assert.ok(scoped.users.every((row) => row.applicationId === 'App_PM' || row.application === 'Project Management'));

const roles = extractAppRoles({
  UserType: 'Super Admin',
  Roles: [{ Name: 'Should not count' }],
  AppRoles: [{ _id: 'Ro9', Name: 'Employee', Application: { _id: 'App_PM', Name: 'Project Management' } }],
});
assert.strictEqual(roles.length, 1);
assert.strictEqual(roles[0].name, 'Employee');
assert.strictEqual(roles[0].applicationId, 'App_PM');

console.log('accessInventoryBuild.test.js ok');
