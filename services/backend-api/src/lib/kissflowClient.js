'use strict';

const fs = require('fs');
const path = require('path');

function repoRoot() {
  return path.resolve(__dirname, '../../../..');
}

function readEnvFileVar(key, filePath) {
  if (!fs.existsSync(filePath)) return '';
  const lines = fs.readFileSync(filePath, 'utf8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq);
    if (name !== key) continue;
    let value = trimmed.slice(eq + 1);
    value = value.replace(/^["']|["']$/g, '');
    return value.trim();
  }
  return '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryWaitMs(res, attempt) {
  const retryAfter = res && res.headers && typeof res.headers.get === 'function'
    ? res.headers.get('retry-after')
    : '';
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.max(seconds * 1000, 500), 12000);
    const dateMs = Date.parse(retryAfter);
    if (Number.isFinite(dateMs)) return Math.min(Math.max(dateMs - Date.now(), 500), 12000);
  }
  return Math.min(800 * (2 ** attempt), 8000);
}

async function fetchKissflow(url, init, retries = 4) {
  let res;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    res = await fetch(url, init);
    if (res.status !== 429 && res.status !== 503) return res;
    if (attempt === retries) return res;
    await res.text().catch(() => '');
    await sleep(retryWaitMs(res, attempt));
  }
  return res;
}

function kissflowHttpError(status, data) {
  if (status === 429) {
    const err = new Error('Kissflow is rate-limiting requests. Wait a minute, then click Sync RGML leads again.');
    err.status = 429;
    err.code = 'KISSFLOW_RATE_LIMITED';
    return err;
  }
  const detail =
    (data && typeof data === 'object' && (data.message || data.error || data.Error))
    || (typeof data === 'string' ? data.slice(0, 200) : '');
  const err = new Error(
    status === 403
      ? '403 Forbidden: Admin Access Key required for Get all items.'
      : status === 401
        ? '401 Unauthorized: check Access Key ID / Secret.'
        : detail
          ? `Kissflow request failed: HTTP ${status} — ${detail}`
          : `Kissflow request failed: HTTP ${status}`,
  );
  err.status = status;
  err.code = 'KISSFLOW_REQUEST_FAILED';
  return err;
}

function normalizeEnvironment(value) {
  const lower = String(value || '').trim().toLowerCase();
  if (lower === 'production' || lower === 'prod') return 'production';
  if (lower === 'development' || lower === 'dev') return 'development';
  return lower;
}

async function readGcpSecret(secretName) {
  const project =
    process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'master-diorama-489103-u2';

  if (process.env.KISSFLOW_KEY && secretName.includes('key-id')) {
    return process.env.KISSFLOW_KEY;
  }
  if (process.env.KISSFLOW_SECRET && secretName.includes('key-secret')) {
    return process.env.KISSFLOW_SECRET;
  }

  try {
    const metadataBase = 'http://metadata.google.internal/computeMetadata/v1';
    const tokenRes = await fetch(`${metadataBase}/instance/service-accounts/default/token`, {
      headers: { 'Metadata-Flavor': 'Google' },
    });
    if (tokenRes.ok) {
      const tokenJson = await tokenRes.json();
      const accessToken = tokenJson.access_token;
      if (accessToken) {
        const url = `https://secretmanager.googleapis.com/v1/projects/${project}/secrets/${secretName}/versions/latest:access`;
        const secretRes = await fetch(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (secretRes.ok) {
          const secretJson = await secretRes.json();
          if (secretJson.payload?.data) {
            return Buffer.from(secretJson.payload.data, 'base64').toString('utf8').trim();
          }
        }
      }
    }
  } catch {
    /* fall through to gcloud CLI for local dev */
  }

  try {
    const { execSync } = require('child_process');
    return String(
      execSync(`gcloud secrets versions access latest --secret=${secretName} --project=${project}`, {
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    ).trim();
  } catch {
    return '';
  }
}

/**
 * Resolve Kissflow credentials for pipeline/API calls.
 * Priority: PostgreSQL UI-saved keys > env vars > apps/admin-ui/.env.local > GCP Secret Manager
 */
async function resolveKissflowCredentials(environment) {
  const env = normalizeEnvironment(environment);
  const isProd = env === 'production';
  const envFile = process.env.KISSFLOW_ENV_FILE || path.join(repoRoot(), 'apps/admin-ui/.env.local');

  let accountId = process.env.KISSFLOW_ACCOUNT_ID || '';
  let keyId = process.env.KISSFLOW_KEY || process.env.KISSFLOW_ACCESS_KEY_ID || '';
  let secret = process.env.KISSFLOW_SECRET || process.env.KISSFLOW_ACCESS_KEY_SECRET || '';
  let storedSubdomain = '';

  try {
    const { getPool, isDatabaseConfigured } = require('./db');
    if (isDatabaseConfigured()) {
      const { rows } = await getPool().query(
        `SELECT kissflow_account_id, subdomain, access_key_id, access_key_secret
           FROM engagement_reporting.kissflow_api_credential
          WHERE environment = $1
          LIMIT 1`,
        [env],
      );
      const stored = rows[0];
      if (stored?.access_key_id && stored?.access_key_secret) {
        return {
          accountId: stored.kissflow_account_id || accountId || (isProd ? 'AcCMptlq60zH' : 'AcCMptp3yqcn'),
          keyId: stored.access_key_id,
          secret: stored.access_key_secret,
          subdomain: stored.subdomain || (isProd ? 'refexgroup' : 'development-refexgroup'),
          baseUrl: process.env.KISSFLOW_BASE_URL || `https://${stored.subdomain || (isProd ? 'refexgroup' : 'development-refexgroup')}.kissflow.com`,
        };
      }
      if (stored) {
        accountId = accountId || stored.kissflow_account_id || '';
        storedSubdomain = stored.subdomain || '';
      }
    }
  } catch {
    /* credential table may be missing in a fresh local database */
  }

  if (isProd) {
    accountId =
      accountId ||
      readEnvFileVar('VITE_KISSFLOW_PROD_ACCOUNT_ID', envFile) ||
      'AcCMptlq60zH';
    keyId = keyId || readEnvFileVar('VITE_KISSFLOW_PROD_ACCESS_KEY_ID', envFile);
    secret = secret || readEnvFileVar('VITE_KISSFLOW_PROD_ACCESS_KEY_SECRET', envFile);
  } else {
    accountId =
      accountId ||
      readEnvFileVar('VITE_KISSFLOW_DEV_ACCOUNT_ID', envFile) ||
      'AcCMptp3yqcn';
    keyId = keyId || readEnvFileVar('VITE_KISSFLOW_DEV_ACCESS_KEY_ID', envFile);
    secret = secret || readEnvFileVar('VITE_KISSFLOW_DEV_ACCESS_KEY_SECRET', envFile);
  }

  if (!keyId || !secret) {
    keyId =
      keyId ||
      (await readGcpSecret('engagement-report-kissflow-key-id')) ||
      (await readGcpSecret('kissflow-developer-key-id'));
    secret =
      secret ||
      (await readGcpSecret('engagement-report-kissflow-key-secret')) ||
      (await readGcpSecret('kissflow-developer-key-secret'));
  }

  const subdomain =
    process.env.KISSFLOW_SUBDOMAIN ||
    storedSubdomain ||
    (isProd ? 'refexgroup' : 'development-refexgroup');

  return {
    accountId,
    keyId,
    secret,
    subdomain,
    baseUrl: process.env.KISSFLOW_BASE_URL || `https://${subdomain}.kissflow.com`,
  };
}

async function kissflowGet({
  environment,
  accountId,
  processId,
  pageNumber = 1,
  pageSize = 1000,
  applyPreference = true,
  applicationId = '',
  credentials,
}) {
  const creds = credentials || (await resolveKissflowCredentials(environment));
  const account = accountId || creds.accountId;
  if (!account || !creds.keyId || !creds.secret) {
    const err = new Error(
      'Kissflow credentials not configured. Run ops/runbooks/sync-kissflow-env-local.sh or set GCP secrets.',
    );
    err.code = 'KISSFLOW_CREDENTIALS_MISSING';
    throw err;
  }

  const pref = applyPreference ? '1' : 'false';
  const appQs = applicationId ? `&_application_id=${encodeURIComponent(applicationId)}` : '';
  const url = `${creds.baseUrl}/process/2/${encodeURIComponent(account)}/admin/${encodeURIComponent(processId)}/item?page_number=${pageNumber}&page_size=${pageSize}&apply_preference=${pref}${appQs}`;

  const res = await fetchKissflow(url, {
    headers: {
      'X-Access-Key-Id': creds.keyId,
      'X-Access-Key-Secret': creds.secret,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0',
    },
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    throw kissflowHttpError(res.status, data);
  }

  return { data, accountId: account, subdomain: creds.subdomain };
}

function extractArray(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const key of ['Data', 'data', 'Users', 'users', 'Items', 'items', 'Result']) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  return [];
}

async function kissflowGetUrl({ environment, urlPath, credentials }) {
  return kissflowRequest({ environment, urlPath, method: 'GET', credentials });
}

/**
 * Generic Kissflow HTTP helper (GET/POST/PUT/PATCH/DELETE).
 * Used by Access Stage-2 mutations (deactivate / group membership).
 */
async function kissflowRequest({
  environment,
  urlPath,
  method = 'GET',
  body,
  credentials,
}) {
  const creds = credentials || (await resolveKissflowCredentials(environment));
  if (!creds.keyId || !creds.secret) {
    const err = new Error('Kissflow credentials not configured');
    err.code = 'KISSFLOW_CREDENTIALS_MISSING';
    throw err;
  }
  const url = `${creds.baseUrl}${urlPath.startsWith('/') ? urlPath : `/${urlPath}`}`;
  const headers = {
    'X-Access-Key-Id': creds.keyId,
    'X-Access-Key-Secret': creds.secret,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0',
  };
  const upper = String(method || 'GET').toUpperCase();
  const init = { method: upper, headers };
  if (body != null && upper !== 'GET' && upper !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetchKissflow(url, init);
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    throw kissflowHttpError(res.status, data);
  }
  return { data, credentials: creds, status: res.status };
}

async function fetchAllKissflowUsers({ environment, accountId, credentials }) {
  const pageSize = 500;
  const all = [];
  for (let page = 1; page <= 50; page += 1) {
    const qs = new URLSearchParams({
      page_number: String(page),
      page_size: String(pageSize),
      user_type: 'User',
      invited_user: 'false',
    });
    const { data } = await kissflowGetUrl({
      environment,
      credentials,
      urlPath: `/user/2/${encodeURIComponent(accountId)}/?${qs.toString()}`,
    });
    const batch = extractArray(data);
    if (!batch.length) break;
    all.push(...batch);
    if (batch.length < pageSize) break;
  }
  return all;
}

async function fetchKissflowUserDetail({ environment, accountId, userId, credentials }) {
  const { data } = await kissflowGetUrl({
    environment,
    credentials,
    urlPath: `/user/2/${encodeURIComponent(accountId)}/${encodeURIComponent(userId)}`,
  });
  return data && typeof data === 'object' ? data : {};
}

async function enrichKissflowUsersWithDetails({
  environment,
  accountId,
  rawUsers,
  credentials,
  concurrency = 8,
}) {
  const enriched = [];
  for (let i = 0; i < rawUsers.length; i += concurrency) {
    const chunk = rawUsers.slice(i, i + concurrency);
    const batch = await Promise.all(
      chunk.map(async (raw) => {
        const userId = pickString(raw, ['_id', 'Id', 'id', 'UserId']);
        if (!userId) return raw;
        try {
          const detail = await fetchKissflowUserDetail({
            environment,
            accountId,
            userId,
            credentials,
          });
          return { ...raw, ...detail, _id: userId };
        } catch {
          return raw;
        }
      }),
    );
    enriched.push(...batch);
  }
  return enriched;
}

async function fetchProcessItemCount({
  environment,
  accountId,
  processId,
  applicationId = '',
  credentials,
}) {
  const creds = credentials || (await resolveKissflowCredentials(environment));
  const account = accountId || creds.accountId;
  const appQs = applicationId ? `&_application_id=${encodeURIComponent(applicationId)}` : '';
  const { data } = await kissflowGetUrl({
    environment,
    credentials: creds,
    urlPath: `/process/2/${encodeURIComponent(account)}/admin/${encodeURIComponent(processId)}/item/appdata/count?apply_preference=false${appQs}`,
  });
  const count = Number(data && (data.Count ?? data.count));
  return Number.isFinite(count) ? count : 0;
}

async function fetchAllProcessItems({
  environment,
  accountId,
  processId,
  applicationId = '',
  credentials,
  pageSize = 1000,
}) {
  const all = [];
  for (let page = 1; page <= 100; page += 1) {
    const { data } = await kissflowGet({
      environment,
      accountId,
      processId,
      pageNumber: page,
      pageSize,
      applyPreference: false,
      applicationId,
      credentials,
    });
    const batch = extractArray(data);
    if (!batch.length) break;
    all.push(...batch);
    if (batch.length < pageSize) break;
  }
  return all;
}

function pickString(obj, keys) {
  // Kissflow person fields are often null; typeof null === 'object', so guard explicitly.
  // Task_ID / Project_ID are frequently numbers — coerce those instead of falling through to _id.
  if (obj == null || typeof obj !== 'object') return '';
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    if (val && typeof val === 'object') {
      const nested = val.Name || val.name || val.v || val.value || val.text || val.Text || val.Id || val.id;
      if (typeof nested === 'string' && nested.trim()) return nested.trim();
      if (typeof nested === 'number' && Number.isFinite(nested)) return String(nested);
    }
  }
  return '';
}

/** Minutes from Closure_Time / TAT / SLA objects (nested Closure_Time / Minutes, not Name). */
function pickSlaMinutes(obj, keys) {
  if (obj == null || typeof obj !== 'object') return undefined;
  const parseOne = (val) => {
    if (val == null || val === '' || val === '—') return null;
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val > 1_000_000 ? val / 60000 : val;
    }
    if (typeof val === 'string') {
      const trimmed = val.trim();
      const n = Number(trimmed);
      if (Number.isFinite(n) && n > 0) return n > 1_000_000 ? n / 60000 : n;
      const hm = trimmed.match(/^(\d+)\s*:\s*(\d+)$/);
      if (hm) return (Number(hm[1]) * 60) + Number(hm[2]);
      return null;
    }
    if (Array.isArray(val)) {
      for (const entry of val) {
        const parsed = parseOne(entry);
        if (parsed != null) return parsed;
      }
      return null;
    }
    if (typeof val === 'object') {
      const nested = val.Closure_Time ?? val.TurnAround_Time_TAT ?? val.SLA_Timing_Min
        ?? val.SLA_Minutes ?? val.Minutes ?? val.minutes ?? val.value ?? val.v;
      if (nested != null && nested !== val) {
        const parsed = parseOne(nested);
        if (parsed != null) return parsed;
      }
      const h = Number(val.Hours ?? val.hours);
      const m = Number(val.Minutes ?? val.minutes);
      const total = (Number.isFinite(h) ? h * 60 : 0) + (Number.isFinite(m) ? m : 0);
      return total > 0 ? total : null;
    }
    return null;
  };
  for (const key of keys) {
    const parsed = parseOne(obj[key]);
    if (parsed != null) return parsed;
  }
  return undefined;
}

function coerceKissflowDate(val) {
  if (val == null) return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val > 1e12 ? val : val * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === 'object') {
    return coerceKissflowDate(val.v || val.dv || val.Date || val.date || null);
  }
  if (typeof val !== 'string') return null;
  const t = val.trim();
  if (!t || !/^\d{4}-\d{2}-\d{2}/.test(t)) return null;
  if (/Z$|[+-]\d{2}(:?\d{2})?$/.test(t)) {
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const withIst = /^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T00:00:00+05:30` : `${t}+05:30`;
  const d = new Date(withIst);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function pickDateTime(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of keys) {
    const parsed = coerceKissflowDate(obj[key]);
    if (parsed) return parsed;
  }
  return null;
}

function normalizeProcessStatus(raw) {
  const value = String(
    raw?._status ||
      raw?.Status ||
      raw?.status ||
      raw?.Process_Status ||
      raw?.process_status ||
      '',
  ).trim();
  const lower = value.toLowerCase();
  if (lower.includes('progress') || lower === 'open' || lower === 'pending') return 'InProgress';
  if (lower.includes('complete') || lower === 'closed' || lower === 'done') return 'Completed';
  if (lower.includes('withdraw') || lower.includes('reject')) return 'Withdrawn';
  return value || 'other';
}

function isProcessStatusLabel(value) {
  const s = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  return (
    s === 'inprogress'
    || s === 'in progress'
    || s === 'completed'
    || s === 'rejected'
    || s === 'withdrawn'
    || s === 'closed'
    || s === 'open'
    || s === 'pending'
    || s === 'draft'
    || s === 'done'
  );
}

/** Current workflow step name from a Kissflow process item. Never use process status as the step. */
function pickCurrentStep(raw) {
  if (!raw || typeof raw !== 'object') return '';
  const fromKf = pickString(raw, ['_current_step', 'Current_Step', 'Step', 'Step_Name', '_activity_name']);
  if (fromKf && !isProcessStatusLabel(fromKf)) return fromKf;
  const mapped = typeof raw.current_step === 'string' ? raw.current_step.trim() : '';
  if (mapped && !isProcessStatusLabel(mapped)) return mapped;
  return fromKf || '';
}

/**
 * ITSM business-closed: Completed/Closed, or InProgress parked on Admin-All
 * reopen / feedback steps (same as dashboard SQL + aasik_ITSM).
 * Those reopen-step tickets must not count as Open.
 */
function isItsmBusinessClosed(raw) {
  const status = normalizeProcessStatus(raw);
  if (status === 'Completed' || status === 'Closed') return true;
  if (status === 'InProgress') {
    const step = pickCurrentStep(raw).toLowerCase();
    return (
      step.includes('it tech reopen')
      || step.includes('reopen window')
      || step.includes('employee feedback')
      || (step.includes('ticket reopen') && !step.includes('reopened'))
    );
  }
  return false;
}

function isItsmBusinessOpen(raw) {
  return normalizeProcessStatus(raw) === 'InProgress' && !isItsmBusinessClosed(raw);
}

module.exports = {
  normalizeEnvironment,
  resolveKissflowCredentials,
  kissflowGet,
  kissflowGetUrl,
  kissflowRequest,
  fetchKissflow,
  fetchAllKissflowUsers,
  fetchKissflowUserDetail,
  enrichKissflowUsersWithDetails,
  fetchAllProcessItems,
  fetchProcessItemCount,
  extractArray,
  pickString,
  pickSlaMinutes,
  pickDateTime,
  coerceKissflowDate,
  normalizeProcessStatus,
  pickCurrentStep,
  isProcessStatusLabel,
  isItsmBusinessClosed,
  isItsmBusinessOpen,
};
