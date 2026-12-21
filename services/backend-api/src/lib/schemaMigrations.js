'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getPool, isDatabaseConfigured } = require('./db');

const LOCK_KEY = 8042026;

function repoRoot() {
  return path.resolve(__dirname, '../../../..');
}

function migrationsDir() {
  const candidates = [
    process.env.MIGRATIONS_DIR,
    path.join(repoRoot(), 'db/migrations'),
    path.join(process.cwd(), 'db/migrations'),
    path.join(process.cwd(), '../../db/migrations'),
    path.join(process.env.REPO_ROOT || '', 'db/migrations'),
    '/app/db/migrations',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (dir && fs.existsSync(dir)) return dir;
  }
  return path.join(repoRoot(), 'db/migrations');
}

function listMigrationFiles() {
  const dir = migrationsDir();
  if (!fs.existsSync(dir)) {
    const err = new Error(`Migration files were not found in ${dir}`);
    err.code = 'MIGRATIONS_DIR_MISSING';
    throw err;
  }
  return fs.readdirSync(dir)
    .filter((name) => /^\d{3}-.+\.sql$/.test(name))
    .sort()
    .map((filename) => {
      const fullPath = path.join(dir, filename);
      const sql = fs.readFileSync(fullPath, 'utf8');
      return {
        id: filename.replace(/\.sql$/, ''),
        filename,
        path: fullPath,
        checksum: crypto.createHash('sha256').update(sql).digest('hex'),
        sql,
      };
    });
}

async function ensureLedger(client) {
  await client.query('CREATE SCHEMA IF NOT EXISTS engagement_reporting');
  await client.query(`
    CREATE TABLE IF NOT EXISTS engagement_reporting.schema_migration (
      migration_id     text PRIMARY KEY,
      applied_at       timestamptz NOT NULL DEFAULT now(),
      applied_by       text NOT NULL,
      checksum         text NOT NULL,
      duration_ms      integer,
      success          boolean NOT NULL DEFAULT true
    )
  `);
}

async function loadAppliedIds(client) {
  const { rows } = await client.query(
    `SELECT migration_id FROM engagement_reporting.schema_migration WHERE success = true`,
  );
  return new Set(rows.map((row) => row.migration_id));
}

async function getMigrationStatus() {
  if (!isDatabaseConfigured()) {
    const err = new Error('PostgreSQL is required to inspect migrations');
    err.code = 'DATABASE_NOT_CONFIGURED';
    throw err;
  }
  const files = listMigrationFiles();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await ensureLedger(client);
    const applied = await loadAppliedIds(client);
    const items = files.map((file) => ({
      id: file.id,
      filename: file.filename,
      applied: applied.has(file.id),
    }));
    return {
      pending: items.filter((item) => !item.applied),
      applied: items.filter((item) => item.applied),
      pending_count: items.filter((item) => !item.applied).length,
      applied_count: items.filter((item) => item.applied).length,
    };
  } finally {
    client.release();
  }
}

async function runPendingMigrations(appliedBy = 'admin') {
  if (!isDatabaseConfigured()) {
    const err = new Error('PostgreSQL is required to run migrations');
    err.code = 'DATABASE_NOT_CONFIGURED';
    throw err;
  }
  const files = listMigrationFiles();
  const pool = getPool();
  const client = await pool.connect();
  const ran = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await ensureLedger(client);
    const applied = await loadAppliedIds(client);
    for (const file of files) {
      if (applied.has(file.id)) continue;
      const started = Date.now();
      try {
        await client.query(file.sql);
        await client.query(
          `INSERT INTO engagement_reporting.schema_migration (
             migration_id, applied_by, checksum, duration_ms, success
           ) VALUES ($1, $2, $3, $4, true)
           ON CONFLICT (migration_id) DO UPDATE SET
             applied_by = EXCLUDED.applied_by,
             checksum = EXCLUDED.checksum,
             duration_ms = EXCLUDED.duration_ms,
             success = true,
             applied_at = now()`,
          [file.id, appliedBy, file.checksum, Date.now() - started],
        );
        ran.push({ id: file.id, filename: file.filename, status: 'applied' });
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          /* connection may already be idle after a failed migration */
        }
        const wrapped = new Error(`${file.filename} failed: ${err.message}`);
        wrapped.code = 'MIGRATION_FAILED';
        wrapped.migration_id = file.id;
        wrapped.applied = ran;
        throw wrapped;
      }
    }
    const status = {
      ran,
      ran_count: ran.length,
      pending_count: 0,
    };
    return status;
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
    } catch {
      /* ignore unlock errors */
    }
    client.release();
  }
}

module.exports = {
  migrationsDir,
  listMigrationFiles,
  getMigrationStatus,
  runPendingMigrations,
};
