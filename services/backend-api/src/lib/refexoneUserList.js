'use strict';

const crypto = require('crypto');
const { getPool, isDatabaseConfigured } = require('./db');
const { resolveInventoryCredentials } = require('./accessInventoryStore');

const DATASET_ID = 'Refexone_UserList';
const BATCH_SIZE = 400;
const PAGE_SIZE = 1000;

const FIELD_MAP = [
  ['Employee ID', 'Employee_ID_1', 'text'],
  ['Title', 'Title_1', 'text'],
  ['First Name', 'First_Name_1', 'text'],
  ['Last Name', 'Last_Name_1', 'text'],
  ['Full Name', 'Full_Name_1', 'text'],
  ['Email', 'Email_1', 'text'],
  ['Personal Email', 'Personal_Email_1', 'text'],
  ['Work Mobile', 'Work_Mobile_1', 'text'],
  ['Personal Mobile', 'Personal_Mobile_1', 'text'],
  ['Gender', 'Gender_1', 'text'],
  ['Date of Birth', 'Date_of_Birth_1', 'text'],
  ['PAN Number', 'PAN_Number_1', 'text'],
  ['Designation', 'Designation_1', 'text'],
  ['Department', 'Department_1', 'text'],
  ['Department Code', 'Department_Code_1', 'text'],
  ['Grade', 'Grade_1', 'text'],
  ['Company', 'Company_1', 'text'],
  ['Legal Entity', 'Legal_Entity_1', 'text'],
  ['Business Line', 'Business_Line_1', 'text'],
  ['Branch', 'Branch_1', 'text'],
  ['Location', 'Location_1', 'text'],
  ['Office Location', 'Office_Location_1', 'text'],
  ['Pincode', 'Pincode_1', 'text'],
  ['Employee Status', 'Employee_Status_1', 'text'],
  ['Employee Status Desc', 'Employee_Status_Desc_1', 'text'],
  ['Employment Status', 'Employment_Status_1', 'text'],
  ['Employment Status Desc', 'Employment_Status_Desc_1', 'text'],
  ['Joining Date', 'Joining_Date_1', 'text'],
  ['Date of Exit', 'Date_of_Exit_1', 'text'],
  ['Added On', 'Added_On_1', 'text'],
  ['L1 Manager Name', 'L1_Manager_Name_1', 'text'],
  ['L1 Manager Email', 'L1_Manager_Email_1', 'text'],
  ['L1 Manager Code', 'L1_Manager_Code_1', 'text'],
  ['L2 Manager Name', 'L2_Manager_Name_1', 'text'],
  ['L2 Manager Email', 'L2_Manager_Email_1', 'text'],
  ['L2 Manager Code', 'L2_Manager_Code_1', 'text'],
  ['System Role', 'System_Role_1', 'text'],
  ['Status', 'Status_1', 'text'],
  ['Created Via', 'Created_Via_1', 'text'],
  ['Last HR Sync', 'Last_HR_Sync_1', 'text'],
];

function text(value) {
  if (value == null) return '';
  return String(value).trim();
}

function lower(value) {
  return text(value).toLowerCase();
}

function newDatasetRowId(usedIds) {
  for (let i = 0; i < 8; i += 1) {
    const id = crypto.randomBytes(9).toString('base64url').replace(/[^A-Za-z0-9]/g, 'A').slice(0, 12);
    if (id && !usedIds.has(id)) {
      usedIds.add(id);
      return id;
    }
  }
  const fallback = `Zz${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`.slice(0, 16);
  usedIds.add(fallback);
  return fallback;
}

function uniqueKeyNumber(name) {
  const match = String(name || '').trim().match(/^ID(\d+)$/i);
  return match ? Number(match[1]) : 0;
}

function formatUniqueId(n) {
  const width = Math.max(5, String(n).length);
  return `ID${String(n).padStart(width, '0')}`;
}

function nextUniqueId(existingNames) {
  let max = 0;
  for (const name of existingNames || []) {
    max = Math.max(max, uniqueKeyNumber(name));
  }
  return formatUniqueId(max + 1);
}

function userMasterRow(user) {
  const row = user || {};
  return {
    employeeId: text(row.adrenalin_employee_id),
    title: text(row.title),
    firstName: text(row.first_name),
    lastName: text(row.last_name),
    fullName: text(row.full_name || row.name),
    email: text(row.email),
    personalEmail: text(row.personal_email),
    workMobile: text(row.work_mobile),
    personalMobile: text(row.employee_mobile || row.mobile),
    gender: text(row.sex),
    dateOfBirth: text(row.date_of_birth),
    panNumber: text(row.pan_number),
    designation: text(row.designation),
    department: text(row.department),
    departmentCode: text(row.department_code),
    grade: text(row.grade),
    company: text(row.company),
    legalEntity: text(row.legal_entity_code),
    businessLine: text(row.business_line),
    branch: text(row.branch_code),
    location: text(row.location),
    officeLocation: text(row.office_location),
    pincode: text(row.employee_pincode),
    employeeStatus: text(row.employee_status),
    employeeStatusDesc: text(row.employee_status_description),
    employmentStatus: text(row.employment_status),
    employmentStatusDesc: text(row.employment_status_description),
    joiningDate: text(row.joining_date),
    dateOfExit: text(row.date_of_exit),
    addedOn: text(row.emp_added_on),
    l1Name: text(row.supervisor_name),
    l1Email: text(row.supervisor_email),
    l1Code: text(row.supervisor_employee_code),
    l2Name: text(row.l2_manager_name),
    l2Email: text(row.l2_manager_email),
    l2Code: text(row.l2_manager_employee_code),
    role: text(row.role),
    status: text(row.status),
    createdVia: text(row.created_via),
    lastHrSync: text(row.hr_synced_at),
  };
}

function datasetPayload(mapped, uniqueId, existingId) {
  const values = {
    'Employee ID': mapped.employeeId,
    Title: mapped.title,
    'First Name': mapped.firstName,
    'Last Name': mapped.lastName,
    'Full Name': mapped.fullName,
    Email: mapped.email,
    'Personal Email': mapped.personalEmail,
    'Work Mobile': mapped.workMobile,
    'Personal Mobile': mapped.personalMobile,
    Gender: mapped.gender,
    'Date of Birth': mapped.dateOfBirth,
    'PAN Number': mapped.panNumber,
    Designation: mapped.designation,
    Department: mapped.department,
    'Department Code': mapped.departmentCode,
    Grade: mapped.grade,
    Company: mapped.company,
    'Legal Entity': mapped.legalEntity,
    'Business Line': mapped.businessLine,
    Branch: mapped.branch,
    Location: mapped.location,
    'Office Location': mapped.officeLocation,
    Pincode: mapped.pincode,
    'Employee Status': mapped.employeeStatus,
    'Employee Status Desc': mapped.employeeStatusDesc,
    'Employment Status': mapped.employmentStatus,
    'Employment Status Desc': mapped.employmentStatusDesc,
    'Joining Date': mapped.joiningDate,
    'Date of Exit': mapped.dateOfExit,
    'Added On': mapped.addedOn,
    'L1 Manager Name': mapped.l1Name,
    'L1 Manager Email': mapped.l1Email,
    'L1 Manager Code': mapped.l1Code,
    'L2 Manager Name': mapped.l2Name,
    'L2 Manager Email': mapped.l2Email,
    'L2 Manager Code': mapped.l2Code,
    'System Role': mapped.role,
    Status: mapped.status,
    'Created Via': mapped.createdVia,
    'Last HR Sync': mapped.lastHrSync,
  };
  const out = { Name: uniqueId };
  if (existingId) out._id = existingId;
  for (const [label, fieldId] of FIELD_MAP) {
    out[fieldId] = text(values[label]);
  }
  return out;
}

function indexExistingRows(rows) {
  const byEmail = new Map();
  const byEmployee = new Map();
  const names = [];
  const ids = [];
  for (const row of rows || []) {
    const name = text(row.Name || row.name);
    if (name) names.push(name);
    const id = text(row._id || row.Id || row.id);
    if (id) ids.push(id);
    const email = lower(row.Email_1 || row.email);
    const employeeId = lower(row.Employee_ID_1 || row.employee_id);
    if (email && !byEmail.has(email)) byEmail.set(email, row);
    if (employeeId && !byEmployee.has(employeeId)) byEmployee.set(employeeId, row);
  }
  return { byEmail, byEmployee, names, ids };
}

function userMasterTime(user) {
  const stamp = text(user?.hr_synced_at) || text(user?.updated_at) || text(user?.created_at);
  const ms = Date.parse(stamp);
  return Number.isFinite(ms) ? ms : 0;
}

/** Higher score = better record to keep when RefexOne lists the same email twice. */
function userMasterKeepScore(user) {
  let score = 0;
  if (lower(user?.status) === 'active') score += 8;
  if (text(user?.adrenalin_employee_id)) score += 4;
  if (text(user?.full_name || user?.name)) score += 1;
  return score;
}

/**
 * One row per person: RefexOne can hold the same work email on several records.
 * Keep the active record that has an employee id, newest HR sync as the tie-break.
 */
function dedupeUserMasterUsers(users) {
  const keptByKey = new Map();
  const order = [];
  const duplicates = [];
  for (const raw of users || []) {
    const email = lower(raw?.email);
    const employeeId = lower(raw?.adrenalin_employee_id);
    const key = email || (employeeId ? `emp:${employeeId}` : '');
    if (!key) {
      order.push({ raw });
      continue;
    }
    const current = keptByKey.get(key);
    if (!current) {
      const slot = { raw, key };
      keptByKey.set(key, slot);
      order.push(slot);
      continue;
    }
    const better =
      userMasterKeepScore(raw) > userMasterKeepScore(current.raw) ||
      (userMasterKeepScore(raw) === userMasterKeepScore(current.raw) &&
        userMasterTime(raw) > userMasterTime(current.raw));
    if (better) {
      duplicates.push({ email: text(current.raw?.email), employeeId: text(current.raw?.adrenalin_employee_id), kept: text(raw?.email) });
      current.raw = raw;
    } else {
      duplicates.push({ email: text(raw?.email), employeeId: text(raw?.adrenalin_employee_id), kept: text(current.raw?.email) });
    }
  }
  return { users: order.map((slot) => slot.raw), duplicates };
}

/** Kissflow rows that share an email with another row (the lowest ID stays). */
function findKissflowDuplicateRows(existingRows) {
  const groups = new Map();
  for (const row of existingRows || []) {
    const email = lower(row.Email_1 || row.email);
    if (!email) continue;
    if (!groups.has(email)) groups.set(email, []);
    groups.get(email).push(row);
  }
  const extras = [];
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    const sorted = [...rows].sort((a, b) => uniqueKeyNumber(a.Name) - uniqueKeyNumber(b.Name));
    extras.push(...sorted.slice(1));
  }
  return extras;
}

function planUserListImport(sourceUsers, existingRows) {
  const deduped = dedupeUserMasterUsers(sourceUsers);
  const users = deduped.users;
  const index = indexExistingRows(existingRows);
  const usedNames = new Set(index.names);
  const usedIds = new Set(index.ids);
  let next = 0;
  for (const name of usedNames) next = Math.max(next, uniqueKeyNumber(name));

  const creates = [];
  const updates = [];
  const skipped = [];

  for (const raw of users || []) {
    const mapped = userMasterRow(raw);
    if (!mapped.email && !mapped.employeeId) {
      skipped.push({ reason: 'missing email and employee id', email: mapped.email });
      continue;
    }
    const existing =
      (mapped.email && index.byEmail.get(lower(mapped.email))) ||
      (mapped.employeeId && index.byEmployee.get(lower(mapped.employeeId))) ||
      null;
    if (existing) {
      const uniqueId = text(existing.Name || existing.name) || nextUniqueId([...usedNames]);
      updates.push(datasetPayload(mapped, uniqueId, text(existing._id || existing.Id || existing.id)));
      continue;
    }
    next += 1;
    let uniqueId = formatUniqueId(next);
    while (usedNames.has(uniqueId)) {
      next += 1;
      uniqueId = formatUniqueId(next);
    }
    usedNames.add(uniqueId);
    creates.push(datasetPayload(mapped, uniqueId, newDatasetRowId(usedIds)));
  }

  return {
    creates,
    updates,
    skipped,
    duplicatesRemoved: deduped.duplicates,
    kissflowDuplicateRows: findKissflowDuplicateRows(existingRows).length,
  };
}

async function ensureTables() {
  if (!isDatabaseConfigured()) return;
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS engagement_reporting.refexone_userlist_config (
      id text PRIMARY KEY DEFAULT 'default',
      user_master_token text NOT NULL DEFAULT '',
      user_master_base_url text NOT NULL DEFAULT 'https://refexone.com',
      kissflow_key_id text NOT NULL DEFAULT '',
      kissflow_key_secret text NOT NULL DEFAULT '',
      dataset_id text NOT NULL DEFAULT 'Refexone_UserList',
      daily_enabled boolean NOT NULL DEFAULT true,
      updated_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS engagement_reporting.refexone_userlist_run (
      id text PRIMARY KEY,
      trigger_source text NOT NULL,
      status text NOT NULL,
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      source_users integer NOT NULL DEFAULT 0,
      kissflow_rows_before integer NOT NULL DEFAULT 0,
      created_rows integer NOT NULL DEFAULT 0,
      updated_rows integer NOT NULL DEFAULT 0,
      skipped_rows integer NOT NULL DEFAULT 0,
      failed_rows integer NOT NULL DEFAULT 0,
      message text,
      detail jsonb NOT NULL DEFAULT '{}'::jsonb
    )
  `);
}

function maskSecret(value) {
  const raw = text(value);
  if (!raw) return '';
  if (raw.length <= 8) return '********';
  return `${raw.slice(0, 4)}…${raw.slice(-4)}`;
}

async function readConfig() {
  await ensureTables();
  const envToken = text(process.env.REFEXONE_USER_MASTER_TOKEN || process.env.USER_MASTER_API_KEY);
  const fallback = {
    userMasterBaseUrl: text(process.env.REFEXONE_USER_MASTER_BASE_URL) || 'https://refexone.com',
    userMasterToken: envToken,
    userMasterTokenMasked: maskSecret(envToken),
    hasUserMasterToken: Boolean(envToken),
    kissflowKeyId: '',
    kissflowKeySecretMasked: '',
    hasKissflowOverride: false,
    datasetId: DATASET_ID,
    dailyEnabled: true,
    source: envToken ? 'environment' : 'empty',
    _kissflowKeySecret: '',
  };
  if (!isDatabaseConfigured()) return fallback;
  const { rows } = await getPool().query(
    `SELECT user_master_token, user_master_base_url, kissflow_key_id, kissflow_key_secret,
            dataset_id, daily_enabled, updated_at
       FROM engagement_reporting.refexone_userlist_config
      WHERE id = 'default'
      LIMIT 1`,
  );
  const row = rows[0];
  if (!row) return fallback;
  const token = text(row.user_master_token) || envToken;
  return {
    userMasterBaseUrl: text(row.user_master_base_url) || fallback.userMasterBaseUrl,
    userMasterToken: token,
    userMasterTokenMasked: maskSecret(token),
    hasUserMasterToken: Boolean(token),
    kissflowKeyId: text(row.kissflow_key_id),
    kissflowKeySecretMasked: maskSecret(row.kissflow_key_secret),
    hasKissflowOverride: Boolean(text(row.kissflow_key_id) && text(row.kissflow_key_secret)),
    datasetId: text(row.dataset_id) || DATASET_ID,
    dailyEnabled: row.daily_enabled !== false,
    updatedAt: row.updated_at,
    source: text(row.user_master_token) ? 'saved' : fallback.source,
    _kissflowKeySecret: text(row.kissflow_key_secret),
  };
}

async function saveConfig(input, updatedBy) {
  await ensureTables();
  if (!isDatabaseConfigured()) {
    const err = new Error('PostgreSQL is required');
    err.code = 'DATABASE_NOT_CONFIGURED';
    throw err;
  }
  const current = await readConfig();
  const token = input.userMasterToken == null || input.userMasterToken === ''
    ? current.userMasterToken
    : text(input.userMasterToken);
  const keyId = input.kissflowKeyId == null ? current.kissflowKeyId : text(input.kissflowKeyId);
  const keySecret = input.kissflowKeySecret == null || input.kissflowKeySecret === ''
    ? text(current._kissflowKeySecret)
    : text(input.kissflowKeySecret);
  const baseUrl = text(input.userMasterBaseUrl) || current.userMasterBaseUrl;
  const dailyEnabled = input.dailyEnabled == null ? current.dailyEnabled : Boolean(input.dailyEnabled);
  await getPool().query(
    `INSERT INTO engagement_reporting.refexone_userlist_config
       (id, user_master_token, user_master_base_url, kissflow_key_id, kissflow_key_secret, dataset_id, daily_enabled, updated_by, updated_at)
     VALUES ('default', $1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (id) DO UPDATE SET
       user_master_token = EXCLUDED.user_master_token,
       user_master_base_url = EXCLUDED.user_master_base_url,
       kissflow_key_id = EXCLUDED.kissflow_key_id,
       kissflow_key_secret = EXCLUDED.kissflow_key_secret,
       daily_enabled = EXCLUDED.daily_enabled,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    [token, baseUrl.replace(/\/$/, ''), keyId, keySecret, DATASET_ID, dailyEnabled, updatedBy || null],
  );
  const saved = await readConfig();
  delete saved.userMasterToken;
  delete saved._kissflowKeySecret;
  return saved;
}

async function resolveKissflowCreds(config) {
  if (config.hasKissflowOverride) {
    return {
      accountId: process.env.KISSFLOW_ACCOUNT_ID || 'AcCMptlq60zH',
      keyId: config.kissflowKeyId,
      secret: config._kissflowKeySecret,
      subdomain: 'refexgroup',
      baseUrl: 'https://refexgroup.kissflow.com',
      source: 'userlist_override',
    };
  }
  const creds = await resolveInventoryCredentials('production');
  if (!creds?.keyId || !creds?.secret) {
    const err = new Error('Kissflow access key id and secret are not configured');
    err.code = 'KISSFLOW_CREDENTIALS_MISSING';
    throw err;
  }
  return creds;
}

async function kissflowFetch(creds, path, { method = 'GET', body, headers } = {}) {
  const url = `${creds.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const init = {
    method,
    headers: {
      'X-Access-Key-Id': creds.keyId,
      'X-Access-Key-Secret': creds.secret,
      Accept: 'application/json',
      ...(headers || {}),
    },
  };
  if (body != null) init.body = body;
  const res = await fetch(url, init);
  const raw = await res.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = raw;
  }
  if (!res.ok) {
    const detail = kissflowErrorDetail(data);
    const err = new Error(detail ? `Kissflow HTTP ${res.status}: ${detail}` : `Kissflow HTTP ${res.status}`);
    err.status = res.status;
    err.code = 'KISSFLOW_REQUEST_FAILED';
    throw err;
  }
  return data;
}

async function fetchUserMaster(config) {
  if (!config.userMasterToken) {
    const err = new Error('Save the RefexOne User Master token first');
    err.code = 'USER_MASTER_TOKEN_MISSING';
    throw err;
  }
  const base = config.userMasterBaseUrl.replace(/\/$/, '');
  const url = `${base}/api/v1/user-master?status=all`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${config.userMasterToken}`,
      'X-API-Key': config.userMasterToken,
      Accept: 'application/json',
    },
  });
  const raw = await res.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(`RefexOne User Master HTTP ${res.status}`);
    err.code = 'USER_MASTER_FETCH_FAILED';
    err.status = res.status;
    throw err;
  }
  const users = Array.isArray(data?.users) ? data.users : [];
  return { total: Number(data?.total || users.length), users };
}

async function fetchDatasetCount(creds, datasetId) {
  const data = await kissflowFetch(
    creds,
    `/dataset/2/${encodeURIComponent(creds.accountId)}/${encodeURIComponent(datasetId)}/count`,
  );
  return Number(data?.count || 0);
}

async function fetchAllDatasetRows(creds, datasetId) {
  const rows = [];
  for (let page = 1; page <= 60; page += 1) {
    const data = await kissflowFetch(
      creds,
      `/dataset/2/${encodeURIComponent(creds.accountId)}/${encodeURIComponent(datasetId)}/list?page_number=${page}&page_size=${PAGE_SIZE}`,
    );
    const batch = Array.isArray(data?.Data) ? data.Data : [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

function kissflowErrorDetail(data) {
  if (typeof data === 'string') return data.slice(0, 240);
  if (!data || typeof data !== 'object') return '';
  const message = text(data.en_message || data.message || data.error);
  const type = text(data.type);
  const field = data.args && typeof data.args === 'object' ? text(data.args.field_id) : '';
  return [type, message, field].filter(Boolean).join(': ');
}

async function postDatasetBatch(creds, datasetId, records) {
  return kissflowFetch(
    creds,
    `/dataset/2/${encodeURIComponent(creds.accountId)}/${encodeURIComponent(datasetId)}/batch`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(records),
    },
  );
}

async function listRuns(limit = 20) {
  await ensureTables();
  if (!isDatabaseConfigured()) return [];
  const { rows } = await getPool().query(
    `SELECT id, trigger_source, status, started_at, finished_at, source_users,
            kissflow_rows_before, created_rows, updated_rows, skipped_rows, failed_rows, message
       FROM engagement_reporting.refexone_userlist_run
      ORDER BY started_at DESC
      LIMIT $1`,
    [limit],
  );
  return rows;
}

async function insertRun(row) {
  if (!isDatabaseConfigured()) return;
  await getPool().query(
    `INSERT INTO engagement_reporting.refexone_userlist_run
      (id, trigger_source, status, source_users, kissflow_rows_before, created_rows, updated_rows, skipped_rows, failed_rows, message, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
    [
      row.id,
      row.triggerSource,
      row.status,
      row.sourceUsers || 0,
      row.kissflowRowsBefore || 0,
      row.createdRows || 0,
      row.updatedRows || 0,
      row.skippedRows || 0,
      row.failedRows || 0,
      row.message || null,
      JSON.stringify(row.detail || {}),
    ],
  );
}

async function finishRun(id, patch) {
  if (!isDatabaseConfigured()) return;
  await getPool().query(
    `UPDATE engagement_reporting.refexone_userlist_run
        SET status = $2,
            finished_at = now(),
            source_users = $3,
            kissflow_rows_before = $4,
            created_rows = $5,
            updated_rows = $6,
            skipped_rows = $7,
            failed_rows = $8,
            message = $9,
            detail = $10::jsonb
      WHERE id = $1`,
    [
      id,
      patch.status,
      patch.sourceUsers || 0,
      patch.kissflowRowsBefore || 0,
      patch.createdRows || 0,
      patch.updatedRows || 0,
      patch.skippedRows || 0,
      patch.failedRows || 0,
      patch.message || null,
      JSON.stringify(patch.detail || {}),
    ],
  );
}

async function previewImport() {
  const config = await readConfig();
  const creds = await resolveKissflowCreds(config);
  const master = await fetchUserMaster(config);
  const count = await fetchDatasetCount(creds, config.datasetId);
  const existing = await fetchAllDatasetRows(creds, config.datasetId);
  const plan = planUserListImport(master.users, existing);
  return {
    sourceUsers: master.users.length,
    kissflowRows: count || existing.length,
    wouldCreate: plan.creates.length,
    wouldUpdate: plan.updates.length,
    skipped: plan.skipped.length,
    duplicatesRemoved: plan.duplicatesRemoved.length,
    kissflowDuplicateRows: plan.kissflowDuplicateRows,
    nextUniqueId: plan.creates[0]?.Name || nextUniqueId(existing.map((row) => row.Name)),
    kissflowCredentialSource: creds.source || 'environment',
    datasetId: config.datasetId,
  };
}

async function runImport({ triggerSource = 'manual' } = {}) {
  const config = await readConfig();
  if (triggerSource === 'daily' && !config.dailyEnabled) {
    return { skipped: true, reason: 'Daily import is turned off' };
  }
  const runId = crypto.randomUUID();
  await insertRun({
    id: runId,
    triggerSource,
    status: 'running',
  });
  try {
    const creds = await resolveKissflowCreds(config);
    const master = await fetchUserMaster(config);
    const existing = await fetchAllDatasetRows(creds, config.datasetId);
    const plan = planUserListImport(master.users, existing);
    const batches = [];
    const work = [...plan.updates, ...plan.creates];
    let failed = 0;
    for (let i = 0; i < work.length; i += BATCH_SIZE) {
      const chunk = work.slice(i, i + BATCH_SIZE);
      try {
        const result = await postDatasetBatch(creds, config.datasetId, chunk);
        batches.push({ size: chunk.length, ok: true, result: summarizeBatch(result) });
      } catch (err) {
        failed += chunk.length;
        batches.push({ size: chunk.length, ok: false, error: err.message });
      }
    }
    const after = await fetchDatasetCount(creds, config.datasetId);
    const status = failed ? (failed === work.length ? 'failed' : 'partial') : 'completed';
    const firstError = batches.find((batch) => !batch.ok)?.error || '';
    const summary = {
      id: runId,
      status,
      sourceUsers: master.users.length,
      kissflowRowsBefore: existing.length,
      kissflowRowsAfter: after,
      createdRows: plan.creates.length,
      updatedRows: plan.updates.length,
      skippedRows: plan.skipped.length,
      failedRows: failed,
      message: failed
        ? `Import finished with ${failed} failed rows${firstError ? `. ${firstError}` : ''}`
        : `Imported ${plan.creates.length} new and updated ${plan.updates.length} existing rows${plan.duplicatesRemoved.length ? `; ${plan.duplicatesRemoved.length} duplicate RefexOne records collapsed` : ''}`,
      duplicatesRemoved: plan.duplicatesRemoved.length,
      detail: {
        batches,
        datasetId: config.datasetId,
        credentialSource: creds.source || 'environment',
        duplicatesRemoved: plan.duplicatesRemoved.length,
        kissflowDuplicateRows: plan.kissflowDuplicateRows,
        duplicateSamples: plan.duplicatesRemoved.slice(0, 25),
      },
    };
    await finishRun(runId, summary);
    return summary;
  } catch (err) {
    await finishRun(runId, {
      status: 'failed',
      message: err.message,
      detail: { code: err.code || 'IMPORT_FAILED' },
    });
    throw err;
  }
}

function summarizeBatch(result) {
  if (Array.isArray(result)) return { count: result.length };
  if (!result || typeof result !== 'object') return { raw: String(result || '').slice(0, 200) };
  return {
    keys: Object.keys(result).slice(0, 12),
    success: result.success ?? result.Success ?? null,
  };
}

function publicConfig(config) {
  return {
    userMasterBaseUrl: config.userMasterBaseUrl,
    userMasterTokenMasked: config.userMasterTokenMasked,
    hasUserMasterToken: config.hasUserMasterToken,
    kissflowKeyId: config.kissflowKeyId,
    kissflowKeySecretMasked: config.kissflowKeySecretMasked,
    hasKissflowOverride: config.hasKissflowOverride,
    datasetId: config.datasetId,
    dailyEnabled: config.dailyEnabled,
    updatedAt: config.updatedAt || null,
    source: config.source,
  };
}

module.exports = {
  DATASET_ID,
  formatUniqueId,
  nextUniqueId,
  planUserListImport,
  dedupeUserMasterUsers,
  findKissflowDuplicateRows,
  readConfig,
  saveConfig,
  publicConfig,
  previewImport,
  runImport,
  listRuns,
  fetchDatasetCount,
  resolveKissflowCreds,
};
