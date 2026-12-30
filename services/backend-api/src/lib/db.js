'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Pool } = require('pg');

let pool = null;
let connector = null;
let socketAliasDir = null;
let initPromise = null;
let forceConnectorOnly = process.env.FORCE_CLOUDSQL_CONNECTOR === 'true'
  || process.env.FORCE_CLOUDSQL_SOCKET === 'false';

function resolvePassword() {
  const value = process.env.PGPASSWORD ?? process.env.PG_PASS ?? '';
  return typeof value === 'string' ? value : String(value);
}

function cloudSqlInstanceName() {
  if (process.env.CLOUD_SQL_CONNECTION_NAME) return process.env.CLOUD_SQL_CONNECTION_NAME;
  const pghost = process.env.PGHOST || '';
  if (pghost.startsWith('/cloudsql/')) return pghost.slice('/cloudsql/'.length);
  return null;
}

function cloudSqlUnixBase(instance = cloudSqlInstanceName()) {
  if (!instance) return null;
  if (process.env.PGHOST && String(process.env.PGHOST).startsWith('/cloudsql/')) {
    return String(process.env.PGHOST);
  }
  return `/cloudsql/${instance}`;
}

function isSocketLike(stat) {
  return Boolean(stat && (stat.isSocket() || (stat.isFile() && !stat.isDirectory())));
}

function resolvePgUnixSocketDir(instance = cloudSqlInstanceName()) {
  if (forceConnectorOnly) return null;
  if (process.env.FORCE_CLOUDSQL_CONNECTOR === 'true') return null;
  // On Cloud Run, default to connector — Gen2 mounts often EISDIR.
  if (process.env.K_SERVICE && process.env.FORCE_CLOUDSQL_SOCKET !== 'true') return null;

  const base = cloudSqlUnixBase(instance);
  if (!base) return null;

  const leafCandidates = [path.join(base, '.s.PGSQL.5432')];
  try {
    for (const name of fs.readdirSync('/cloudsql')) {
      leafCandidates.push(path.join('/cloudsql', name, '.s.PGSQL.5432'));
    }
  } catch { /* missing */ }

  for (const leaf of leafCandidates) {
    try {
      const st = fs.statSync(leaf);
      if (st.isDirectory()) continue;
      if (!isSocketLike(st)) continue;
      const parent = path.dirname(leaf);
      const verify = fs.statSync(path.join(parent, '.s.PGSQL.5432'));
      if (verify.isDirectory() || !isSocketLike(verify)) continue;
      return parent;
    } catch { /* skip */ }
  }

  try {
    const baseStat = fs.statSync(base);
    if (isSocketLike(baseStat) && !baseStat.isDirectory()) {
      if (socketAliasDir) {
        try { fs.rmSync(socketAliasDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
      socketAliasDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-cloudsql-'));
      fs.symlinkSync(base, path.join(socketAliasDir, '.s.PGSQL.5432'));
      return socketAliasDir;
    }
  } catch { /* ignore */ }

  return null;
}

function isDatabaseConfigured() {
  if (process.env.SKIP_DATABASE === 'true') return false;
  if (process.env.DATABASE_URL) return true;
  if (cloudSqlInstanceName()) return Boolean(process.env.PGPASSWORD || process.env.PG_PASS);
  return Boolean(process.env.PGPASSWORD || process.env.PG_PASS || process.env.PG_CONNECT === 'true');
}

function poolOptions(extra = {}) {
  const statementTimeoutMs = Math.max(5000, Number(process.env.PG_STATEMENT_TIMEOUT_MS || 30000));
  return {
    max: Math.max(2, Number(process.env.PG_POOL_MAX || 4)),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 20000),
    // Guardrail: every new client gets a session statement_timeout (SET LOCAL
    // outside a transaction is a no-op and was letting queries hang forever).
    options: `-c statement_timeout=${statementTimeoutMs}`,
    ...extra,
  };
}

function markConnectorOnly(reason) {
  if (!forceConnectorOnly) {
    console.warn('[pg-pool] forcing cloud-sql-connector:', reason);
  }
  forceConnectorOnly = true;
}

async function initPoolViaConnector(instance, auth) {
  const { Connector, IpAddressTypes } = require('@google-cloud/cloud-sql-connector');
  connector = new Connector();
  const clientOpts = await connector.getOptions({
    instanceConnectionName: instance,
    ipType: IpAddressTypes.PUBLIC,
  });
  console.log(JSON.stringify({
    msg: 'pg-pool using cloud-sql-connector',
    instance,
    force_connector: forceConnectorOnly,
  }));
  return guardPool(new Pool(poolOptions({
    ...clientOpts,
    ...auth,
  })));
}

async function initDatabase() {
  if (pool) return pool;
  if (!isDatabaseConfigured()) return null;
  if (!initPromise) {
    initPromise = initDatabaseOnce().finally(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

async function initDatabaseOnce() {
  if (pool) return pool;
  if (!isDatabaseConfigured()) return null;

  if (process.env.DATABASE_URL) {
    pool = guardPool(new Pool(poolOptions({ connectionString: process.env.DATABASE_URL })));
    return pool;
  }

  const instance = cloudSqlInstanceName();
  if (instance) {
    const auth = {
      user: process.env.PGUSER || 'postgres',
      password: resolvePassword(),
      database: process.env.PGDATABASE || 'engagement_reporting',
    };
    const socketDir = resolvePgUnixSocketDir(instance);
    if (socketDir) {
      console.log(JSON.stringify({ msg: 'pg-pool using cloudsql unix socket dir', socketDir }));
      pool = guardPool(new Pool(poolOptions({ host: socketDir, ...auth })));
      return pool;
    }
    pool = await initPoolViaConnector(instance, auth);
    return pool;
  }

  pool = guardPool(new Pool(poolOptions({
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: resolvePassword(),
    database: process.env.PGDATABASE || 'engagement_reporting',
  })));
  return pool;
}

function isDeadConnectionError(err) {
  const msg = String(err && err.message || '');
  const code = String(err && err.code || '');
  return code === 'ECONNRESET'
    || code === 'EISDIR'
    || code === 'ENOENT'
    || code === '57P01'
    || code === '57P03'
    || code === 'ETIMEDOUT'
    || /terminat|not yet connected|Connection ended|ECONNRESET|server closed|TLS connection|timeout exceeded when trying to connect|connection timeout|EISDIR|ENOENT/i.test(msg);
}

function guardPool(nextPool) {
  nextPool.on('error', (err) => {
    console.error('[pg-pool] idle client error', err && err.message);
    // Only hard-reset on Cloud SQL socket mount failures. Ending the pool on
    // transient idle errors (timeouts / resets) aborts in-flight mirror syncs
    // with "Cannot use a pool after calling end on the pool".
    const msg = String(err && err.message || '');
    if (err.code === 'EISDIR' || err.code === 'ENOENT' || /EISDIR|ENOENT/i.test(msg)) {
      markConnectorOnly(msg);
      resetPool().catch(() => undefined);
    }
  });
  return nextPool;
}

async function resetPool() {
  const oldPool = pool;
  const oldConnector = connector;
  pool = null;
  connector = null;
  if (oldPool) { try { await oldPool.end(); } catch { /* ignore */ } }
  if (oldConnector) { try { await oldConnector.close(); } catch { /* ignore */ } }
  if (socketAliasDir) {
    try { fs.rmSync(socketAliasDir, { recursive: true, force: true }); } catch { /* ignore */ }
    socketAliasDir = null;
  }
  return initDatabase();
}

function getPool() {
  if (!pool) {
    throw Object.assign(new Error('DATABASE_NOT_INITIALIZED'), { code: 'DATABASE_NOT_INITIALIZED' });
  }
  return pool;
}

async function requirePool() {
  await initDatabase();
  return getPool();
}

async function withPoolClient(fn) {
  await initDatabase();
  let client;
  try {
    client = await getPool().connect();
  } catch (err) {
    if (!isDeadConnectionError(err)) throw err;
    if (/EISDIR|ENOENT/i.test(String(err && err.message || '')) || err.code === 'EISDIR' || err.code === 'ENOENT') {
      markConnectorOnly(err.message);
    }
    await resetPool();
    client = await getPool().connect();
  }
  try {
    return await fn(client);
  } finally {
    try { client.release(); } catch { /* ignore */ }
  }
}

async function checkConnection() {
  if (!isDatabaseConfigured()) {
    throw Object.assign(new Error('DATABASE_NOT_CONFIGURED'), { code: 'DATABASE_NOT_CONFIGURED' });
  }
  await withPoolClient(async (client) => {
    await client.query('SELECT 1');
  });
  return true;
}

function debugCloudSqlFs() {
  const instance = cloudSqlInstanceName();
  const out = {
    instance,
    forceConnectorOnly,
    forceEnv: process.env.FORCE_CLOUDSQL_CONNECTOR || null,
    cloudsql: null,
    resolvedDir: null,
  };
  try {
    out.cloudsql = fs.readdirSync('/cloudsql').map((name) => {
      const full = path.join('/cloudsql', name);
      try {
        const st = fs.statSync(full);
        const row = {
          name,
          isDirectory: st.isDirectory(),
          isSocket: st.isSocket(),
          isFile: st.isFile(),
        };
        if (st.isDirectory()) {
          row.children = fs.readdirSync(full).map((child) => {
            const childPath = path.join(full, child);
            try {
              const cst = fs.statSync(childPath);
              return {
                name: child,
                isDirectory: cst.isDirectory(),
                isSocket: cst.isSocket(),
                isFile: cst.isFile(),
              };
            } catch (err) {
              return { name: child, error: err.message };
            }
          });
        }
        return row;
      } catch (err) {
        return { name, error: err.message };
      }
    });
  } catch (err) {
    out.cloudsqlError = err.message;
  }
  try {
    out.resolvedDir = resolvePgUnixSocketDir(instance);
  } catch (err) {
    out.resolvedError = err.message;
  }
  return out;
}

module.exports = {
  getPool,
  requirePool,
  initDatabase,
  checkConnection,
  isDatabaseConfigured,
  resolvePassword,
  resetPool,
  withPoolClient,
  isDeadConnectionError,
  debugCloudSqlFs,
  resolvePgUnixSocketDir,
};
