'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { resolveSession } = require('../lib/session');
const { isAdminRole } = require('../lib/platformUsers');
const { getPool, isDatabaseConfigured } = require('../lib/db');
const { addGcpSecretVersion, gcpProject } = require('../lib/gcpSecrets');

const router = express.Router();

const KEY_ID_SECRET =
  process.env.KISSFLOW_KEY_ID_SECRET ||
  process.env.KISSFLOW_ACCESS_KEY_ID_SECRET ||
  'kissflow-developer-key-id';
const KEY_SECRET_SECRET =
  process.env.KISSFLOW_KEY_SECRET_SECRET ||
  process.env.KISSFLOW_ACCESS_KEY_SECRET_SECRET ||
  'kissflow-developer-key-secret';

async function requireAdmin(req, res) {
  const session = await resolveSession(req);
  if (!session) {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in required', 401);
    return null;
  }
  if (process.env.NODE_ENV === 'production' && session.source === 'dev_stub') {
    fail(
      res,
      req.correlationId,
      'UNAUTHENTICATED',
      'Sign in with an Admin account to manage Kissflow API credentials',
      401,
    );
    return null;
  }
  if (!isAdminRole(session.role)) {
    fail(res, req.correlationId, 'FORBIDDEN', 'Only Admin users can manage Kissflow API credentials', 403);
    return null;
  }
  return session;
}

function normalizeEnvironment(value) {
  const raw = String(value || 'production').trim().toLowerCase();
  if (raw === 'development' || raw === 'dev') return 'development';
  return 'production';
}

function maskSecret(value) {
  const s = String(value || '');
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, s.length - 4))}${s.slice(-4)}`;
}

function applyEnvRuntime({ environment, accountId, subdomain, accessKeyId, accessKeySecret }) {
  if (environment === 'production') {
    if (accountId) process.env.KISSFLOW_ACCOUNT_ID = accountId;
    if (subdomain) process.env.KISSFLOW_SUBDOMAIN = subdomain;
    if (accessKeyId) {
      process.env.KISSFLOW_KEY = accessKeyId;
      process.env.KISSFLOW_ACCESS_KEY_ID = accessKeyId;
    }
    if (accessKeySecret) {
      process.env.KISSFLOW_SECRET = accessKeySecret;
      process.env.KISSFLOW_ACCESS_KEY_SECRET = accessKeySecret;
    }
  }
}

/**
 * GET /settings/kissflow?environment=production
 * Returns stored credentials for Access UI (admin only).
 */
router.get('/kissflow', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const environment = normalizeEnvironment(req.query.environment);
  if (!isDatabaseConfigured()) {
    return fail(
      res,
      req.correlationId,
      'DATABASE_NOT_CONFIGURED',
      'PostgreSQL is required to load stored Kissflow API credentials',
      503,
    );
  }

  try {
    const { rows } = await getPool().query(
      `SELECT environment, kissflow_account_id, subdomain, access_key_id, access_key_secret,
              updated_by, updated_at, created_at
         FROM engagement_reporting.kissflow_api_credential
        WHERE environment = $1
        LIMIT 1`,
      [environment],
    );
    const row = rows[0];
    if (!row) {
      return ok(res, req.correlationId, {
        configured: false,
        environment,
        kissflow_account_id: '',
        subdomain: environment === 'production' ? 'refexgroup' : 'development-refexgroup',
        access_key_id: '',
        access_key_secret: '',
        access_key_secret_masked: '',
        note: 'No Kissflow API credentials stored yet for this environment.',
      });
    }

    return ok(res, req.correlationId, {
      configured: true,
      environment: row.environment,
      kissflow_account_id: row.kissflow_account_id,
      subdomain: row.subdomain,
      access_key_id: row.access_key_id,
      // Admin Access inventory runs client-side and needs the secret after reload.
      access_key_secret: row.access_key_secret,
      access_key_secret_masked: maskSecret(row.access_key_secret),
      updated_by: row.updated_by || null,
      updated_at: row.updated_at,
      created_at: row.created_at,
      note: 'Credentials loaded from PostgreSQL (admin only).',
    });
  } catch (err) {
    if (/kissflow_api_credential/i.test(String(err.message || ''))) {
      return fail(
        res,
        req.correlationId,
        'SCHEMA_NOT_MIGRATED',
        'Run db/migrations/004-kissflow-api-credentials.sql',
        503,
      );
    }
    return fail(res, req.correlationId, 'KISSFLOW_SETTINGS_LOAD_FAILED', err.message, 500, true);
  }
});

/**
 * PUT /settings/kissflow
 * Body: { environment, kissflow_account_id, subdomain, access_key_id, access_key_secret }
 * Persists to PostgreSQL. Also best-effort writes GCP Secret Manager (like SMTP).
 */
router.put('/kissflow', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;

  if (!isDatabaseConfigured()) {
    return fail(
      res,
      req.correlationId,
      'DATABASE_NOT_CONFIGURED',
      'PostgreSQL is required to store Kissflow API credentials',
      503,
    );
  }

  const body = req.body || {};
  const environment = normalizeEnvironment(body.environment);
  const accountId = String(body.kissflow_account_id || body.account_id || '').trim();
  const subdomain = String(body.subdomain || '').trim();
  const accessKeyId = String(body.access_key_id || '').trim();
  let accessKeySecret = String(body.access_key_secret || '').trim();

  if (!accountId) {
    return fail(res, req.correlationId, 'INVALID_ACCOUNT_ID', 'kissflow_account_id is required', 400);
  }
  if (!subdomain) {
    return fail(res, req.correlationId, 'INVALID_SUBDOMAIN', 'subdomain is required', 400);
  }
  if (!accessKeyId) {
    return fail(res, req.correlationId, 'INVALID_ACCESS_KEY_ID', 'access_key_id is required', 400);
  }

  try {
    // Leave secret blank → keep existing secret.
    if (!accessKeySecret) {
      const existing = await getPool().query(
        `SELECT access_key_secret
           FROM engagement_reporting.kissflow_api_credential
          WHERE environment = $1
          LIMIT 1`,
        [environment],
      );
      accessKeySecret = String(existing.rows[0]?.access_key_secret || '').trim();
      if (!accessKeySecret) {
        return fail(
          res,
          req.correlationId,
          'INVALID_ACCESS_KEY_SECRET',
          'access_key_secret is required on first save',
          400,
        );
      }
    }

    const updatedBy = session.email || session.sub || session.id || 'admin';
    const { rows } = await getPool().query(
      `INSERT INTO engagement_reporting.kissflow_api_credential (
          environment, kissflow_account_id, subdomain, access_key_id, access_key_secret, updated_by
        ) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (environment) DO UPDATE SET
          kissflow_account_id = EXCLUDED.kissflow_account_id,
          subdomain = EXCLUDED.subdomain,
          access_key_id = EXCLUDED.access_key_id,
          access_key_secret = EXCLUDED.access_key_secret,
          updated_by = EXCLUDED.updated_by,
          updated_at = now()
        RETURNING environment, kissflow_account_id, subdomain, access_key_id, updated_at`,
      [environment, accountId, subdomain, accessKeyId, accessKeySecret, updatedBy],
    );

    applyEnvRuntime({
      environment,
      accountId,
      subdomain,
      accessKeyId,
      accessKeySecret,
    });

    let secretManager = { attempted: false, updated: [], warning: null };
    if (environment === 'production') {
      secretManager.attempted = true;
      try {
        const idResult = await addGcpSecretVersion(KEY_ID_SECRET, accessKeyId);
        const secretResult = await addGcpSecretVersion(KEY_SECRET_SECRET, accessKeySecret);
        secretManager.updated = [
          { secret: KEY_ID_SECRET, version: idResult.name },
          { secret: KEY_SECRET_SECRET, version: secretResult.name },
        ];
      } catch (smErr) {
        secretManager.warning = smErr.message || 'Secret Manager update skipped';
      }
    }

    const saved = rows[0];
    return ok(res, req.correlationId, {
      configured: true,
      stored_in: 'postgresql',
      environment: saved.environment,
      kissflow_account_id: saved.kissflow_account_id,
      subdomain: saved.subdomain,
      access_key_id: saved.access_key_id,
      access_key_secret_masked: maskSecret(accessKeySecret),
      updated_at: saved.updated_at,
      secret_manager: {
        ...secretManager,
        project: gcpProject(),
      },
      note: 'Kissflow API credentials saved to PostgreSQL for Access inventory.',
    });
  } catch (err) {
    if (/kissflow_api_credential/i.test(String(err.message || ''))) {
      return fail(
        res,
        req.correlationId,
        'SCHEMA_NOT_MIGRATED',
        'Run db/migrations/004-kissflow-api-credentials.sql',
        503,
      );
    }
    return fail(
      res,
      req.correlationId,
      err.code || 'KISSFLOW_SETTINGS_UPDATE_FAILED',
      err.message,
      err.status || 500,
      true,
    );
  }
});

module.exports = router;
