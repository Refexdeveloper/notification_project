'use strict';

const assert = require('assert');
const { listMigrationFiles, migrationsDir } = require('../services/backend-api/src/lib/schemaMigrations');

const files = listMigrationFiles();
assert.ok(files.length >= 11, 'expected numbered SQL migrations');
assert.strictEqual(files[0].filename, '001-canonical-engagement-model.sql');
assert.ok(files.some((file) => file.filename === '004-kissflow-api-credentials.sql'));
assert.ok(files.every((file) => file.checksum && file.checksum.length === 64));
assert.ok(migrationsDir().includes('migrations'));

console.log('schema-migrations.test.js passed');
