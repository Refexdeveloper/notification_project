'use strict';

const assert = require('assert');
const db = require('../services/backend-api/src/lib/db');

assert.strictEqual(typeof db.initDatabase, 'function');
assert.strictEqual(typeof db.getPool, 'function');
assert.strictEqual(typeof db.requirePool, 'function');

const source = require('fs').readFileSync(
  require('path').join(__dirname, '../services/backend-api/src/lib/db.js'),
  'utf8',
);
assert.match(source, /let initPromise = null/);
assert.match(source, /initPromise = initDatabaseOnce\(\)/);

const appSource = require('fs').readFileSync(
  require('path').join(__dirname, '../services/backend-api/src/app.js'),
  'utf8',
);
assert.match(appSource, /await initDatabase\(\)/);

const followupRouteSource = require('fs').readFileSync(
  require('path').join(__dirname, '../services/backend-api/src/routes/followupReminders.js'),
  'utf8',
);
assert.match(followupRouteSource, /await initDatabase\(\)/);
assert.match(followupRouteSource, /await dbReady/);

console.log('db-init-lock.test.js passed');
