'use strict';

const { requirePool, isDatabaseConfigured } = require('./db');
const {
  coerceKissflowDate,
  fetchAllKissflowUsers,
  fetchAllProcessItems,
  fetchProcessItemCount,
  kissflowGetUrl,
  resolveKissflowCredentials,
} = require('./kissflowClient');
const { extractFieldsFromItems, readFieldDiscovery } = require('./fieldDiscovery');
const { sendTransactionalMail } = require('./smtpTransactional');
const { extraProcessIdsForApplication, LEAD_APP_ID, LEAD_PROCESS_ID } = require('./leadScope');
const { mirrorEnabled } = require('./mirrorStore');

const DEFAULT_TZ = 'Asia/Kolkata';
const MAIL_FONT = 'Arial, Helvetica, sans-serif';
const CLOSED_RE = /closed|close|completed|complete|done|rejected|withdrawn|cancelled|canceled/i;
const DRAFT_RE = /draft/i;
const RGML_WEBSITE = 'Refex Mobility';
const LIVE_LEAD_CACHE_MS = 5 * 60 * 1000;
const FOLLOWUP_DATETIME_FIELD = 'Latest_Followup_Date';
const FOLLOWUP_RECIPIENT_FIELD = 'Final_Sales_Person_user';
const FOLLOWUP_TITLE_FIELD = 'Name';
const FOLLOWUP_STATUS_FIELD = 'Lead_Status';
const liveLeadCache = new Map();
const liveLeadInflight = new Map();
const USER_DIRECTORY_CACHE_MS = 10 * 60 * 1000;
const userDirectoryCache = new Map();

function unwrap(value) {
  if (value == null) return value;
  if (typeof value === 'object' && !Array.isArray(value) && ('v' in value || 'dv' in value)) {
    return value.v ?? value.dv;
  }
  return value;
}

function asText(value) {
  const raw = unwrap(value);
  if (raw == null) return '';
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return String(raw).trim();
  }
  if (Array.isArray(raw)) {
    return raw.map(asText).filter(Boolean).join(', ');
  }
  if (typeof raw === 'object') {
    return String(raw.Name || raw.name || raw.Email || raw.email || raw._id || '').trim();
  }
  return '';
}

function extractEmail(value) {
  const raw = unwrap(value);
  if (raw == null) return '';
  if (typeof raw === 'string') {
    const match = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    return match ? match[0].toLowerCase() : '';
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const email = extractEmail(item);
      if (email) return email;
    }
    return '';
  }
  if (typeof raw === 'object') {
    return extractEmail(
      raw.Email || raw.email || raw.MailId || raw.UserName || raw.Sales_Person_Email
        || raw.Final_sales_person_email || raw.v || '',
    );
  }
  return '';
}

function isDateOnly(value) {
  const raw = unwrap(value);
  return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim());
}

function normalizeKissflowDateTime(value) {
  const raw = unwrap(value);
  if (raw == null) return raw;
  if (typeof raw !== 'string') return raw;
  return raw.trim().replace(/\s+Asia\/Kolkata$/i, '').replace(/\s+[A-Za-z]+\/[A-Za-z_]+$/, '');
}

function parseFollowupAt(value) {
  const normalized = normalizeKissflowDateTime(value);
  if (isDateOnly(normalized)) {
    const iso = coerceKissflowDate(`${String(normalized).trim()}T09:00:00`);
    return iso ? new Date(iso) : null;
  }
  const iso = coerceKissflowDate(normalized);
  return iso ? new Date(iso) : null;
}

function istParts(date, timeZone = DEFAULT_TZ) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    ymd: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function formatIst(date, timeZone = DEFAULT_TZ) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

function isClosedStatus(status) {
  const text = String(status || '').trim();
  if (!text) return false;
  return CLOSED_RE.test(text) || DRAFT_RE.test(text);
}

function readPayloadField(payload, fieldName) {
  if (!payload || !fieldName) return undefined;
  if (Object.prototype.hasOwnProperty.call(payload, fieldName)) return payload[fieldName];
  const lower = fieldName.toLowerCase();
  for (const [key, value] of Object.entries(payload)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

function leadCustomer(payload) {
  return asText(readPayloadField(payload, 'Untitled_Field'))
    || asText(payload.Customer)
    || asText(payload.Customer_Name)
    || asText(payload.Company_Name);
}

function leadStage(payload) {
  return asText(readPayloadField(payload, 'RGML_Lead_Stages'))
    || asText(payload.Lead_Stage)
    || asText(payload.Stage);
}

function leadTitle(payload, titleField) {
  return asText(readPayloadField(payload, titleField))
    || asText(payload.Name)
    || asText(payload.Lead_Name)
    || asText(payload.Subject)
    || asText(payload._request_number)
    || asText(payload._id)
    || 'Follow-up';
}

function leadStatus(payload, statusField, processStatus) {
  return asText(readPayloadField(payload, statusField))
    || asText(payload.Lead_Status)
    || asText(payload.Status)
    || asText(payload._status)
    || asText(processStatus);
}

function isFollowupDatetimeField(name) {
  const value = String(name || '').trim();
  if (!value) return false;
  if (/deadline/i.test(value)) return false;
  return /follow[_ ]?up/i.test(value) || value === FOLLOWUP_DATETIME_FIELD || value === 'latest_followup_date';
}

function leadTrackerFieldMap() {
  return {
    datetime_field: FOLLOWUP_DATETIME_FIELD,
    recipient_field: FOLLOWUP_RECIPIENT_FIELD,
    title_field: FOLLOWUP_TITLE_FIELD,
    status_field: FOLLOWUP_STATUS_FIELD,
  };
}

function normalizeFollowupConfig(config) {
  if (!config) return config;
  if (config.application_id === LEAD_APP_ID || !config.application_id) {
    return { ...config, ...leadTrackerFieldMap() };
  }
  if (!isFollowupDatetimeField(config.datetime_field)) {
    return { ...config, datetime_field: FOLLOWUP_DATETIME_FIELD };
  }
  return config;
}

function suggestFieldMap(fields, applicationId) {
  const names = (fields || []).map((f) => f.name || f.id).filter(Boolean);
  const find = (candidates) => candidates.find((name) => names.includes(name)) || '';
  if (applicationId === LEAD_APP_ID) return leadTrackerFieldMap();
  const datetime = find(['Latest_Followup_Date', 'latest_followup_date', 'Follow_Up_Date_Time', 'Followup_Date', 'Follow_up_Date', 'Next_Followup']);
  const recipient = find(['Final_Sales_Person_user', 'Final_sales_person_email', 'Final', 'Sales_Person_1', 'Sales_Person', 'Assigned_To', '_current_assigned_to', 'Owner']);
  const title = find(['Name', 'Lead_Number', 'Lead_Name', 'Subject', 'Title']);
  const status = find(['Lead_Status', 'Status', '_status']);
  return {
    datetime_field: datetime || FOLLOWUP_DATETIME_FIELD,
    recipient_field: recipient,
    title_field: title,
    status_field: status,
  };
}

function defaultConfig(environment, applicationId) {
  return {
    environment,
    application_id: applicationId,
    process_id: '',
    enabled: false,
    datetime_field: FOLLOWUP_DATETIME_FIELD,
    recipient_field: FOLLOWUP_RECIPIENT_FIELD,
    title_field: FOLLOWUP_TITLE_FIELD,
    status_field: FOLLOWUP_STATUS_FIELD,
    reminder_minutes: 30,
    upcoming_enabled: true,
    digest_enabled: true,
    digest_hour: 8,
    digest_minute: 0,
    timezone: DEFAULT_TZ,
    skip_closed: true,
  };
}

function userIdFromValue(value) {
  const raw = unwrap(value);
  if (!raw) return '';
  if (typeof raw === 'string' && !raw.includes('@')) return raw.trim();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = userIdFromValue(item);
      if (id) return id;
    }
    return '';
  }
  if (typeof raw === 'object') return String(raw._id || raw.Id || raw.id || '').trim();
  return '';
}

function resolveRecipientEmail(payload, config, userDirectory = new Map()) {
  const configured = readPayloadField(payload, config.recipient_field);
  const direct = extractEmail(configured)
    || extractEmail(payload.Final_sales_person_email)
    || extractEmail(payload.Final);
  if (direct) return direct;
  const userId = userIdFromValue(configured) || userIdFromValue(payload.Final_Sales_Person_user);
  if (userId && userDirectory.has(userId)) return userDirectory.get(userId);
  return extractEmail(payload._current_assigned_to);
}

function followupTableRows(payload) {
  const table = payload['Table::Follow_Up_Details'] || payload.Follow_Up_Details || payload.Table_Follow_Up_Details;
  return Array.isArray(table) ? table.filter((row) => row && typeof row === 'object') : [];
}

function isPlannedFollowup(row) {
  const status = asText(row.Follow_Up_Status || row.Status);
  if (!status) return true;
  return !/done|complete|closed|cancel|missed/i.test(status);
}

function collectFollowupEvents(payload, config) {
  const events = [];
  for (const row of followupTableRows(payload)) {
    if (!isPlannedFollowup(row)) continue;
    const at = parseFollowupAt(row.Follow_Up_Date_Time || row.Follow_Up_Date);
    if (!at) continue;
    events.push({
      followup_id: String(row._id || `${payload._id || 'lead'}-${at.toISOString()}`),
      followup_at: at,
      description: asText(row.Follow_Up_Description),
    });
  }
  if (events.length) return events;

  const fallback = parseFollowupAt(
    payload.Latest_Followup_Date
      || payload.latest_followup_date
      || (isFollowupDatetimeField(config && config.datetime_field)
        ? readPayloadField(payload, config.datetime_field)
        : null),
  );
  if (!fallback) return [];
  return [{
    followup_id: String(payload._id || 'lead'),
    followup_at: fallback,
    description: '',
  }];
}

function mapFollowupRow(row, config, userDirectory = new Map()) {
  return expandLeadFollowups(row, config, userDirectory)[0];
}

function expandLeadFollowups(row, config, userDirectory = new Map()) {
  const payload = row.source_payload && typeof row.source_payload === 'object' ? row.source_payload : {};
  const recipient = resolveRecipientEmail(payload, config, userDirectory);
  const status = leadStatus(payload, config.status_field, row.process_status);
  const leadId = String(row.instance_id || payload._id || '');
  const base = {
    process_id: row.process_id,
    title: leadTitle(payload, config.title_field) || asText(payload.Lead_Number),
    customer: leadCustomer(payload),
    lead_stage: leadStage(payload),
    request_id: asText(payload.Lead_Number) || asText(payload.Lead_ID) || asText(payload._request_number) || asText(row.request_id) || leadId,
    status,
    recipient_email: recipient,
    recipient_name: asText(payload.Final_Sales_Person_user),
    closed: Boolean(config.skip_closed && isClosedStatus(status)),
  };
  const events = collectFollowupEvents(payload, config);
  if (!events.length) {
    return [{
      ...base,
      instance_id: leadId,
      followup_at: null,
      followup_label: '',
      description: '',
    }];
  }
  return events.map((event) => ({
    ...base,
    instance_id: events.length > 1 || event.followup_id !== leadId ? `${leadId}:${event.followup_id}` : leadId,
    lead_instance_id: leadId,
    followup_at: event.followup_at.toISOString(),
    followup_label: formatIst(event.followup_at, config.timezone || DEFAULT_TZ),
    description: event.description,
  }));
}

function classifyFollowups(items, config, now = new Date()) {
  const tz = config.timezone || DEFAULT_TZ;
  const today = istParts(now, tz).ymd;
  const windowMs = Math.max(5, Number(config.reminder_minutes) || 30) * 60 * 1000;
  const upcoming = [];
  const todayItems = [];
  const skipped = [];

  for (const item of items) {
    if (!item.followup_at) {
      skipped.push({ ...item, reason: 'missing_datetime' });
      continue;
    }
    if (!item.recipient_email) {
      skipped.push({ ...item, reason: 'missing_recipient' });
      continue;
    }
    if (item.closed) {
      skipped.push({ ...item, reason: 'closed' });
      continue;
    }
    const at = new Date(item.followup_at);
    const delta = at.getTime() - now.getTime();
    if (delta <= 0) {
      skipped.push({ ...item, reason: 'past' });
      continue;
    }
    const ymd = istParts(at, tz).ymd;
    if (ymd === today) todayItems.push(item);
    if (delta <= windowMs) upcoming.push(item);
  }

  upcoming.sort((a, b) => String(a.followup_at).localeCompare(String(b.followup_at)));
  todayItems.sort((a, b) => String(a.followup_at).localeCompare(String(b.followup_at)));
  return { upcoming, today: todayItems, skipped };
}

function groupByRecipient(items) {
  const map = new Map();
  for (const item of items) {
    const key = item.recipient_email;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function statusPill(status) {
  const label = String(status || 'Open').trim() || 'Open';
  const closed = /closed|close|completed|complete|done|rejected|withdrawn|cancelled|canceled/i.test(label);
  const bg = closed ? '#f1f5f9' : '#e8f7ee';
  const color = closed ? '#475569' : '#146c43';
  const border = closed ? '#e2e8f0' : '#b7e4c7';
  return `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${bg};border:1px solid ${border};color:${color};font-family:${MAIL_FONT};font-size:11px;font-weight:bold;letter-spacing:0.2px;">${escapeHtml(label)}</span>`;
}

function renderFollowupList(items) {
  return items.map((item, index) => {
    const bg = index % 2 === 0 ? '#ffffff' : '#f8fafc';
    const cell = `padding:12px 12px;border-bottom:1px solid #e8eef5;background:${bg};font-family:${MAIL_FONT};`;
    return `<tr>
      <td style="${cell}color:#1e4f8a;font-size:12.5px;white-space:nowrap;">${escapeHtml(item.followup_label)}</td>
      <td style="${cell}color:#0f172a;font-size:13px;font-weight:bold;">${escapeHtml(item.customer || '—')}</td>
      <td style="${cell}color:#1e4f8a;font-size:12.5px;font-weight:bold;">${escapeHtml(item.lead_stage || '—')}</td>
      <td style="${cell}color:#334155;font-size:12.5px;">${escapeHtml(item.title)}</td>
      <td style="${cell}color:#64748b;font-size:12px;">${escapeHtml(item.request_id)}</td>
      <td style="${cell}">${statusPill(item.status)}</td>
    </tr>`;
  }).join('');
}

function wrapFollowupMail({ eyebrow, title, intro, items, accent, accentSoft, footer }) {
  const countLabel = items.length === 1 ? '1 follow-up' : `${items.length} follow-ups`;
  const th = `padding:11px 12px;background:${accent};color:#ffffff;font-family:${MAIL_FONT};font-size:11px;letter-spacing:0.4px;text-transform:uppercase;`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f6;margin:0;padding:0;font-family:${MAIL_FONT};">
  <tr><td align="center" style="padding:28px 12px;font-family:${MAIL_FONT};">
    <table role="presentation" width="680" cellpadding="0" cellspacing="0" style="width:100%;max-width:680px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;font-family:${MAIL_FONT};">
      <tr><td style="padding:22px 28px 16px 28px;background:#ffffff;font-family:${MAIL_FONT};">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
          <td valign="middle" width="168" style="font-family:${MAIL_FONT};">
            <img src="https://storage.googleapis.com/aasik-refex-report-assets/refexone-logo.png" alt="refexOne" width="148" style="display:block;max-width:148px;height:auto;border:0;">
          </td>
          <td valign="middle" style="padding-left:16px;border-left:1px solid #e5e7eb;font-family:${MAIL_FONT};">
            <div style="font-family:${MAIL_FONT};font-size:11px;font-weight:bold;letter-spacing:0.8px;text-transform:uppercase;color:${accent};">${escapeHtml(eyebrow)}</div>
            <div style="font-family:${MAIL_FONT};font-size:20px;font-weight:bold;color:#0f172a;margin-top:4px;">${escapeHtml(title)}</div>
            <div style="font-family:${MAIL_FONT};font-size:12px;color:#64748b;margin-top:4px;">Lead Tracker &middot; Refex Mobility</div>
          </td>
        </tr></table>
      </td></tr>
      <tr><td style="height:6px;background:${accent};line-height:6px;font-size:0;font-family:${MAIL_FONT};">&nbsp;</td></tr>
      <tr><td style="padding:22px 28px 8px 28px;font-family:${MAIL_FONT};">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="background:${accentSoft};border:1px solid ${accent}33;border-radius:10px;padding:14px 16px;font-family:${MAIL_FONT};">
              <div style="font-family:${MAIL_FONT};font-size:14px;color:#0f172a;line-height:1.5;">${escapeHtml(intro)}</div>
              <div style="font-family:${MAIL_FONT};font-size:12px;color:#64748b;margin-top:6px;">${escapeHtml(countLabel)} &middot; times shown in IST</div>
            </td>
          </tr>
        </table>
      </td></tr>
      <tr><td style="padding:16px 28px 8px 28px;font-family:${MAIL_FONT};">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;font-family:${MAIL_FONT};">
          <tr>
            <th align="left" style="${th}">When</th>
            <th align="left" style="${th}">Customer</th>
            <th align="left" style="${th}">Lead Stage</th>
            <th align="left" style="${th}">Lead</th>
            <th align="left" style="${th}">ID</th>
            <th align="left" style="${th}">Status</th>
          </tr>
          ${renderFollowupList(items)}
        </table>
      </td></tr>
      <tr><td style="padding:16px 28px 24px 28px;font-family:${MAIL_FONT};font-size:12px;color:#64748b;line-height:1.5;">
        ${escapeHtml(footer)}
      </td></tr>
    </table>
  </td></tr>
</table>`;
}

function buildUpcomingMail(items, config) {
  const minutes = Number(config.reminder_minutes) || 30;
  const first = items[0];
  const subject = items.length === 1
    ? `Follow-up in ${minutes} minutes: ${first.title}`
    : `${items.length} follow-ups in the next ${minutes} minutes`;
  const intro = items.length === 1
    ? `In the next ${minutes} minutes you have this follow-up scheduled.`
    : `In the next ${minutes} minutes you have ${items.length} follow-ups scheduled.`;
  const html = wrapFollowupMail({
    eyebrow: 'Upcoming reminder',
    title: `Follow-up in ${minutes} minutes`,
    intro,
    items,
    accent: '#c2410c',
    accentSoft: '#fff7ed',
    footer: 'Please contact the customer at the scheduled time. This reminder was sent by Notification Engine.',
  });
  const text = `${intro}\n\n${items.map((item) => `- ${item.followup_label} · ${item.customer || '—'} · ${item.lead_stage || '—'} · ${item.title} (${item.request_id})`).join('\n')}`;
  return { subject, html, text };
}

function buildDigestMail(items, config, now = new Date()) {
  const tz = config.timezone || DEFAULT_TZ;
  const day = istParts(now, tz).ymd;
  const subject = `Today's follow-ups (${items.length}) · ${day}`;
  const intro = items.length === 1
    ? 'You have 1 follow-up today.'
    : `You have ${items.length} follow-ups today.`;
  const html = wrapFollowupMail({
    eyebrow: 'Morning digest',
    title: "Today's follow-ups",
    intro,
    items,
    accent: '#1e4f8a',
    accentSoft: '#f2f6fb',
    footer: `Digest for ${day}. Please complete each follow-up and update Lead Tracker afterwards.`,
  });
  const text = `${intro}\n\n${items.map((item) => `- ${item.followup_label} · ${item.customer || '—'} · ${item.lead_stage || '—'} · ${item.title} (${item.request_id})`).join('\n')}`;
  return { subject, html, text, day };
}

function digestDue(config, now = new Date()) {
  const tz = config.timezone || DEFAULT_TZ;
  const parts = istParts(now, tz);
  const dueMinutes = (Number(config.digest_hour) || 8) * 60 + (Number(config.digest_minute) || 0);
  const nowMinutes = parts.hour * 60 + parts.minute;
  return nowMinutes >= dueMinutes && nowMinutes < dueMinutes + 180;
}

async function loadConfig(environment, applicationId) {
  const { rows } = await (await requirePool()).query(
    `SELECT * FROM engagement_reporting.followup_reminder_config
     WHERE environment = $1 AND application_id = $2
     LIMIT 1`,
    [environment, applicationId],
  );
  return rows[0] ? normalizeFollowupConfig(rows[0]) : null;
}

async function listConfigs() {
  const { rows } = await (await requirePool()).query(
    `SELECT c.*, a.application_name
     FROM engagement_reporting.followup_reminder_config c
     LEFT JOIN engagement_reporting.application a
       ON a.environment = c.environment AND a.application_id = c.application_id AND a.is_current = true
     ORDER BY COALESCE(a.application_name, c.application_id)`,
  );
  return rows.map((row) => normalizeFollowupConfig(row));
}

async function saveConfig(environment, applicationId, body, updatedBy) {
  const current = (await loadConfig(environment, applicationId)) || defaultConfig(environment, applicationId);
  const mapped = normalizeFollowupConfig({
    ...current,
    application_id: applicationId,
    datetime_field: body.datetime_field != null ? String(body.datetime_field).trim() : current.datetime_field,
    recipient_field: body.recipient_field != null ? String(body.recipient_field).trim() : current.recipient_field,
    title_field: body.title_field != null ? String(body.title_field).trim() : current.title_field,
    status_field: body.status_field != null ? String(body.status_field).trim() : current.status_field,
  });
  const next = {
    process_id: body.process_id != null ? String(body.process_id).trim() : current.process_id,
    enabled: body.enabled != null ? Boolean(body.enabled) : current.enabled,
    datetime_field: mapped.datetime_field,
    recipient_field: mapped.recipient_field,
    title_field: mapped.title_field,
    status_field: mapped.status_field,
    reminder_minutes: body.reminder_minutes != null ? Number(body.reminder_minutes) : current.reminder_minutes,
    upcoming_enabled: body.upcoming_enabled != null ? Boolean(body.upcoming_enabled) : current.upcoming_enabled,
    digest_enabled: body.digest_enabled != null ? Boolean(body.digest_enabled) : current.digest_enabled,
    digest_hour: body.digest_hour != null ? Number(body.digest_hour) : current.digest_hour,
    digest_minute: body.digest_minute != null ? Number(body.digest_minute) : current.digest_minute,
    timezone: body.timezone != null ? String(body.timezone).trim() || DEFAULT_TZ : current.timezone,
    skip_closed: body.skip_closed != null ? Boolean(body.skip_closed) : current.skip_closed,
  };
  const { rows } = await (await requirePool()).query(
    `INSERT INTO engagement_reporting.followup_reminder_config (
       environment, application_id, process_id, enabled, datetime_field, recipient_field,
       title_field, status_field, reminder_minutes, upcoming_enabled, digest_enabled,
       digest_hour, digest_minute, timezone, skip_closed, updated_by, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, now())
     ON CONFLICT (environment, application_id) DO UPDATE SET
       process_id = EXCLUDED.process_id,
       enabled = EXCLUDED.enabled,
       datetime_field = EXCLUDED.datetime_field,
       recipient_field = EXCLUDED.recipient_field,
       title_field = EXCLUDED.title_field,
       status_field = EXCLUDED.status_field,
       reminder_minutes = EXCLUDED.reminder_minutes,
       upcoming_enabled = EXCLUDED.upcoming_enabled,
       digest_enabled = EXCLUDED.digest_enabled,
       digest_hour = EXCLUDED.digest_hour,
       digest_minute = EXCLUDED.digest_minute,
       timezone = EXCLUDED.timezone,
       skip_closed = EXCLUDED.skip_closed,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()
     RETURNING *`,
    [
      environment, applicationId, next.process_id || null, next.enabled, next.datetime_field,
      next.recipient_field, next.title_field, next.status_field, next.reminder_minutes,
      next.upcoming_enabled, next.digest_enabled, next.digest_hour, next.digest_minute,
      next.timezone, next.skip_closed, updatedBy || null,
    ],
  );
  return normalizeFollowupConfig(rows[0]);
}

async function listProcesses(environment, applicationId) {
  const { rows } = await (await requirePool()).query(
    `SELECT process_id, process_name, source_payload
     FROM engagement_reporting.process
     WHERE environment = $1 AND application_id = $2 AND is_current = true
     ORDER BY process_name`,
    [environment, applicationId],
  );
  return rows;
}

async function loadRecords(environment, applicationId, processId) {
  const processIds = [];
  if (processId) processIds.push(processId);
  else {
    const processes = await listProcesses(environment, applicationId);
    for (const row of processes) processIds.push(row.process_id);
    for (const extra of extraProcessIdsForApplication(applicationId)) {
      if (!processIds.includes(extra)) processIds.push(extra);
    }
  }
  if (!processIds.length) processIds.push(applicationId);

  const mirror = !mirrorEnabled() ? { rows: [] } : await (await requirePool()).query(
    `SELECT process_id, instance_id, process_status, request_id, source_payload
     FROM kissflow_mirror.item
     WHERE environment = $1
       AND application_id = $2
       AND process_id = ANY($3::text[])
       AND is_deleted = false`,
    [environment, applicationId, processIds],
  ).catch((err) => {
    if (err.code === '42P01') return { rows: [] };
    throw err;
  });
  if (applicationId === LEAD_APP_ID) {
    const pid = processId || LEAD_PROCESS_ID;
    const cached = liveLeadCache.get(`${environment}:${applicationId}:${pid}`);
    if (cached && Date.now() - cached.at < LIVE_LEAD_CACHE_MS) return cached.value;

    const rgmlMirror = mirror.rows.filter((row) => isRgmlLead(row.source_payload || {}));
    if (rgmlMirror.length) {
      return {
        source: 'mirror',
        items: rgmlMirror,
        total_count: mirror.rows.length,
        rgml_count: rgmlMirror.length,
      };
    }

    try {
      const live = await loadLiveLeadRecords(environment, applicationId, processId);
      if (live) return live;
    } catch (err) {
      console.warn(JSON.stringify({ msg: 'followup live lead fetch skipped', error: err.message }));
    }
  }
  if (mirror.rows.length) return { source: 'mirror', items: mirror.rows };

  const snapshot = await (await requirePool()).query(
    `SELECT DISTINCT ON (i.process_id, i.instance_id)
        i.process_id, i.instance_id, i.process_status, i.request_id, i.source_payload
     FROM engagement_reporting.item i
     WHERE i.environment = $1
       AND i.process_id = ANY($2::text[])
     ORDER BY i.process_id, i.instance_id, i.snapshot_at DESC`,
    [environment, processIds],
  );
  return { source: snapshot.rows.length ? 'snapshot' : 'empty', items: snapshot.rows };
}

async function loadUserDirectory(environment) {
  const cached = userDirectoryCache.get(environment);
  if (cached && Date.now() - cached.at < USER_DIRECTORY_CACHE_MS) return cached.value;

  const directory = new Map();
  try {
    const { rows } = await (await requirePool()).query(
      `SELECT DISTINCT ON (user_id) user_id, email
       FROM engagement_reporting."user"
       WHERE environment = $1 AND email IS NOT NULL AND email <> ''
       ORDER BY user_id, snapshot_at DESC`,
      [environment],
    );
    for (const row of rows) {
      if (row.user_id && row.email) directory.set(String(row.user_id), String(row.email).toLowerCase());
    }
  } catch {
    /* user snapshot table may be empty locally */
  }

  if (directory.size < 20) {
    try {
      const credentials = await resolveKissflowCredentials(environment);
      if (credentials.keyId && credentials.secret) {
        const users = await fetchAllKissflowUsers({
          environment,
          accountId: credentials.accountId,
          credentials,
        });
        for (const user of users) {
          const id = String(user._id || user.Id || '').trim();
          const email = extractEmail(user.Email || user.email || user.UserName);
          if (id && email) directory.set(id, email);
        }
      }
    } catch {
      /* live user lookup is optional when Kissflow keys are missing */
    }
  }
  userDirectoryCache.set(environment, { at: Date.now(), value: directory });
  return directory;
}

function websiteOf(payload) {
  return asText(payload && (payload.Website_and_form || payload.Website || payload.Form_Name));
}

function isRgmlLead(payload) {
  return websiteOf(payload).toLowerCase() === RGML_WEBSITE.toLowerCase();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function mapPool(items, concurrency, mapper) {
  const out = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const chunk = items.slice(i, i + concurrency);
    out.push(...await Promise.all(chunk.map(mapper)));
    if (i + concurrency < items.length) await sleep(250);
  }
  return out;
}

async function fetchLeadDetail({ environment, processId, instanceId, credentials, applicationId }) {
  const account = credentials.accountId;
  const appQs = applicationId ? `?_application_id=${encodeURIComponent(applicationId)}` : '';
  const { data } = await kissflowGetUrl({
    environment,
    credentials,
    urlPath: `/process/2/${encodeURIComponent(account)}/admin/${encodeURIComponent(processId)}/${encodeURIComponent(instanceId)}${appQs}`,
  });
  return data && typeof data === 'object' ? data : null;
}

async function persistLiveLeads(environment, applicationId, items) {
  if (!items.length || !mirrorEnabled()) return;
  const pool = await requirePool();
  for (let i = 0; i < items.length; i += 50) {
    const chunk = items.slice(i, i + 50);
    const values = [];
    const params = [];
    chunk.forEach((item, index) => {
      const offset = index * 8;
      values.push(`($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}::jsonb, $${offset + 8}, false)`);
      params.push(
        environment,
        applicationId,
        item.process_id,
        item.instance_id,
        item.process_status || null,
        item.request_id || null,
        JSON.stringify(item.source_payload || {}),
        `live-${item.instance_id}`,
      );
    });
    await pool.query(
      `INSERT INTO kissflow_mirror.item (
         environment, application_id, process_id, instance_id, process_status,
         request_id, source_payload, row_hash, is_deleted
       ) VALUES ${values.join(',')}
       ON CONFLICT (environment, process_id, instance_id) DO UPDATE SET
         application_id = EXCLUDED.application_id,
         process_status = EXCLUDED.process_status,
         request_id = EXCLUDED.request_id,
         source_payload = EXCLUDED.source_payload,
         row_hash = EXCLUDED.row_hash,
         synced_at = now(),
         is_deleted = false`,
      params,
    ).catch((err) => {
      if (err.code !== '42P01') throw err;
    });
  }
}

async function markMissingRgmlLeadsDeleted(environment, applicationId, processId, liveInstanceIds) {
  if (!liveInstanceIds.length || !mirrorEnabled()) return;
  await (await requirePool()).query(
    `UPDATE kissflow_mirror.item
     SET is_deleted = true, synced_at = now()
     WHERE environment = $1
       AND application_id = $2
       AND process_id = $3
       AND is_deleted = false
       AND COALESCE(source_payload->>'Website_and_form', '') = $4
       AND NOT (instance_id = ANY($5::text[]))`,
    [environment, applicationId, processId, RGML_WEBSITE, liveInstanceIds],
  ).catch((err) => {
    if (err.code !== '42P01') throw err;
  });
}

async function fetchLiveLeadRecords(environment, applicationId, processId) {
  const credentials = await resolveKissflowCredentials(environment);
  if (!credentials.keyId || !credentials.secret) return null;
  const pid = processId || LEAD_PROCESS_ID;

  const totalCount = await fetchProcessItemCount({
    environment,
    accountId: credentials.accountId,
    processId: pid,
    applicationId,
    credentials,
  }).catch(() => 0);

  const list = await fetchAllProcessItems({
    environment,
    accountId: credentials.accountId,
    processId: pid,
    applicationId,
    credentials,
    pageSize: 1000,
  });

  const candidates = list.filter((item) => {
    const site = websiteOf(item);
    return !site || isRgmlLead(item);
  });

  const detailed = await mapPool(candidates, 3, async (item) => {
    const instanceId = String(item._id || item.Instance_ID || '').trim();
    if (!instanceId) return null;
    let payload = item;
    try {
      const detail = await fetchLeadDetail({
        environment,
        processId: pid,
        instanceId,
        credentials,
        applicationId,
      });
      if (detail) payload = { ...item, ...detail };
    } catch {
      payload = item;
    }
    if (!isRgmlLead(payload)) return null;
    return {
      process_id: pid,
      instance_id: instanceId,
      process_status: payload._status || item._status,
      request_id: payload.Lead_Number || payload._request_number,
      source_payload: payload,
    };
  });

  const items = detailed.filter(Boolean);
  await persistLiveLeads(environment, applicationId, items).catch((err) => {
    console.warn(JSON.stringify({ msg: 'followup live lead persist skipped', error: err.message }));
  });
  await markMissingRgmlLeadsDeleted(
    environment,
    applicationId,
    pid,
    items.map((item) => item.instance_id),
  ).catch((err) => {
    console.warn(JSON.stringify({ msg: 'followup stale lead cleanup skipped', error: err.message }));
  });
  return {
    source: 'kissflow_live',
    items,
    total_count: totalCount || list.length,
    rgml_count: items.length,
  };
}

async function loadLiveLeadRecords(environment, applicationId, processId) {
  const pid = processId || LEAD_PROCESS_ID;
  const cacheKey = `${environment}:${applicationId}:${pid}`;
  const cached = liveLeadCache.get(cacheKey);
  if (cached && Date.now() - cached.at < LIVE_LEAD_CACHE_MS) return cached.value;
  if (liveLeadInflight.has(cacheKey)) return liveLeadInflight.get(cacheKey);

  const pending = fetchLiveLeadRecords(environment, applicationId, pid)
    .then((value) => {
      if (value) liveLeadCache.set(cacheKey, { at: Date.now(), value });
      return value;
    })
    .finally(() => {
      liveLeadInflight.delete(cacheKey);
    });
  liveLeadInflight.set(cacheKey, pending);
  return pending;
}

function mergeFieldLists(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const field of list || []) {
      const name = field && (field.name || field.id);
      if (!name || map.has(name)) continue;
      map.set(name, field);
    }
  }
  return [...map.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

function fieldsFromLeadRecords(items) {
  const payloads = (items || []).map((row) => row.source_payload).filter(Boolean);
  const extracted = extractFieldsFromItems(payloads);
  const tableFields = [];
  for (const payload of payloads) {
    for (const row of followupTableRows(payload)) {
      tableFields.push(...extractFieldsFromItems([row]).fields);
    }
  }
  return mergeFieldLists(extracted.fields, tableFields);
}

async function listFields(environment, applicationId, processId) {
  const processes = await listProcesses(environment, applicationId);
  const selected = processId || processes[0]?.process_id || applicationId;
  const processRow = processes.find((row) => row.process_id === selected) || processes[0];
  const discovery = readFieldDiscovery(processRow?.source_payload);
  const discoveredNames = new Set((discovery.fields || []).map((field) => field.name));
  const discoveryReady = discovery.fields.length
    && discoveredNames.has(FOLLOWUP_DATETIME_FIELD)
    && discoveredNames.has(FOLLOWUP_RECIPIENT_FIELD);
  if (discoveryReady) {
    return {
      process_id: processRow?.process_id || selected,
      processes: processes.map((row) => ({ process_id: row.process_id, process_name: row.process_name })),
      fields: discovery.fields,
      source: 'discovery',
      synced_at: discovery.syncedAt,
      suggested: suggestFieldMap(discovery.fields, applicationId),
    };
  }
  const records = await loadRecords(environment, applicationId, selected);
  const recordFields = fieldsFromLeadRecords(records.items);
  const fields = mergeFieldLists(discovery.fields, recordFields);
  return {
    process_id: processRow?.process_id || selected,
    processes: processes.map((row) => ({ process_id: row.process_id, process_name: row.process_name })),
    fields,
    source: records.source !== 'empty' ? records.source : (discovery.fields.length ? 'discovery' : 'empty'),
    synced_at: discovery.syncedAt,
    suggested: suggestFieldMap(fields, applicationId),
  };
}

async function previewFollowups(environment, applicationId, configOverride) {
  const saved = (await loadConfig(environment, applicationId)) || defaultConfig(environment, applicationId);
  const cleanOverride = {};
  for (const [key, value] of Object.entries(configOverride || {})) {
    if (value != null && String(value).trim() !== '') cleanOverride[key] = value;
  }
  const config = normalizeFollowupConfig({ ...saved, ...cleanOverride, application_id: applicationId });
  const records = await loadRecords(environment, applicationId, config.process_id);
  const userDirectory = await loadUserDirectory(environment);
  const mapped = records.items.flatMap((row) => expandLeadFollowups(row, config, userDirectory));
  const classified = classifyFollowups(mapped, config);
  return {
    config,
    source: records.source,
    record_count: records.items.length,
    mapped_count: mapped.filter((row) => row.followup_at).length,
    total_count: records.total_count || records.items.length,
    rgml_count: records.rgml_count || records.items.length,
    mapped,
    ...classified,
  };
}

async function syncRgmlLeads(environment, applicationId, processId) {
  const pid = processId || LEAD_PROCESS_ID;
  const cacheKey = `${environment}:${applicationId}:${pid}`;
  liveLeadCache.delete(cacheKey);
  const live = await fetchLiveLeadRecords(environment, applicationId, pid);
  if (!live) {
    const err = new Error('Kissflow credentials are missing. Save the Access Key ID and Secret on Follow-up reminders.');
    err.code = 'KISSFLOW_CREDENTIALS_MISSING';
    throw err;
  }
  liveLeadCache.set(cacheKey, { at: Date.now(), value: live });
  const preview = await previewFollowups(environment, applicationId, { process_id: pid });
  return {
    source: live.source,
    total_count: live.total_count,
    rgml_count: live.rgml_count,
    record_count: live.items.length,
    mapped_count: preview.mapped_count,
    upcoming: preview.upcoming,
    today: preview.today,
    skipped: preview.skipped,
  };
}

async function syncScheduledRgmlLeads({ environment = 'production' } = {}) {
  const env = environment || 'production';
  const configs = isDatabaseConfigured() ? await listConfigs().catch(() => []) : [];
  const targets = configs.filter((row) => row.application_id === LEAD_APP_ID && row.environment === env);
  if (!targets.length) {
    targets.push({
      environment: env,
      application_id: LEAD_APP_ID,
      process_id: LEAD_PROCESS_ID,
    });
  }
  const results = [];
  for (const config of targets) {
    const live = await syncRgmlLeads(config.environment, config.application_id, config.process_id || LEAD_PROCESS_ID);
    results.push({
      environment: config.environment,
      application_id: config.application_id,
      process_id: config.process_id || LEAD_PROCESS_ID,
      source: live.source,
      total_count: live.total_count,
      rgml_count: live.rgml_count,
      record_count: live.record_count,
      mapped_count: live.mapped_count,
    });
  }
  return { ran: results.length, results };
}

function pickMockFollowupItems(preview, now = new Date()) {
  if (preview.today && preview.today.length) {
    return { items: preview.today, used_sample: false, source: 'today' };
  }
  const futureOpen = (preview.mapped || [])
    .filter((row) => row.followup_at && row.recipient_email && !row.closed && new Date(row.followup_at).getTime() > now.getTime())
    .sort((a, b) => String(a.followup_at).localeCompare(String(b.followup_at)))
    .slice(0, 5);
  if (futureOpen.length) {
    return { items: futureOpen, used_sample: false, source: 'upcoming' };
  }
  return {
    items: [{
      followup_label: formatIst(new Date(now.getTime() + 30 * 60 * 1000), preview.config.timezone || DEFAULT_TZ),
      title: 'LEAD-Refex Mobility-0000 - Sample lead',
      customer: 'Sample customer',
      lead_stage: 'Identified',
      request_id: 'LEAD-Refex Mobility-0000',
      status: 'Open',
    }],
    used_sample: true,
    source: 'sample',
  };
}

async function sendMockFollowupMail({ environment, applicationId, to, configOverride } = {}) {
  const preview = await previewFollowups(environment, applicationId, configOverride);
  const now = new Date();
  const picked = pickMockFollowupItems(preview, now);
  const items = picked.items;
  const mail = buildDigestMail(items, preview.config, now);
  const subject = `[Mock] ${mail.subject}`;
  const banner = picked.used_sample
    ? 'This is a mock of the today follow-up email. No remaining open RGML follow-ups were found, so this sample shows the layout. Live sends go to each lead owner.'
    : picked.source === 'today'
      ? 'This is a mock of the today follow-up email. Live sends go to each lead owner.'
      : 'This is a mock of the today follow-up email. No remaining follow-ups are left today, so the next open RGML follow-ups are shown. Live sends go to each lead owner.';
  const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f6;font-family:${MAIL_FONT};">
    <tr><td align="center" style="padding:16px 12px 0 12px;font-family:${MAIL_FONT};">
      <table role="presentation" width="680" cellpadding="0" cellspacing="0" style="width:100%;max-width:680px;font-family:${MAIL_FONT};">
        <tr><td style="padding:10px 14px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;font-family:${MAIL_FONT};font-size:12.5px;color:#1e3a8a;line-height:1.45;">
          ${escapeHtml(banner)}
        </td></tr>
      </table>
    </td></tr>
  </table>
  ${mail.html}`;
  const text = `${banner}\n\n${mail.text}`;
  const sent = await sendMailSafe({ to, subject, text, html });
  const saved = preview.config.config_id ? preview.config : await loadConfig(environment, applicationId);
  if (saved?.config_id) {
    await recordSend({
      config_id: saved.config_id,
      kind: 'test',
      instance_id: `mock-digest:${now.toISOString()}`,
      followup_at: now.toISOString(),
      recipient_email: to,
      intended_recipient: to,
      subject,
      status: sent.ok ? 'sent' : 'failed',
      error_message: sent.ok ? null : sent.error,
      trigger_source: 'test',
      payload: { mock: true, items, used_sample: picked.used_sample, source: picked.source },
    });
  }
  return {
    to,
    subject,
    html,
    text,
    item_count: items.length,
    used_sample: picked.used_sample,
    source: picked.source,
    status: sent.ok ? 'sent' : 'failed',
    reason: sent.ok ? null : sent.error,
    items,
  };
}

async function alreadySent(configId, kind, instanceId, followupAt, recipient) {
  const { rows } = await (await requirePool()).query(
    `SELECT send_id FROM engagement_reporting.followup_reminder_send
     WHERE config_id = $1 AND kind = $2 AND instance_id = $3
       AND followup_at = $4 AND recipient_email = $5 AND status = 'sent'
     LIMIT 1`,
    [configId, kind, instanceId, followupAt, recipient],
  );
  return Boolean(rows.length);
}

function friendlySendError(err) {
  const code = err && err.code;
  const message = String((err && err.message) || err || 'Send failed');
  if (code === 'SMTP_NOT_CONFIGURED' || /SMTP is not configured/i.test(message)) {
    return 'SMTP is not configured. Add the SMTP user and app password in Settings.';
  }
  return message;
}

async function recordSend(row) {
  await (await requirePool()).query(
    `INSERT INTO engagement_reporting.followup_reminder_send (
       config_id, kind, instance_id, followup_at, recipient_email, subject, status,
       error_message, payload, trigger_source, intended_recipient
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)`,
    [
      row.config_id, row.kind, row.instance_id, row.followup_at, row.recipient_email,
      row.subject, row.status, row.error_message || null, JSON.stringify(row.payload || {}),
      row.trigger_source || 'manual', row.intended_recipient || row.recipient_email,
    ],
  );
}

async function sendMailSafe({ to, subject, text, html }) {
  try {
    await sendTransactionalMail({ to, subject, text, html });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: friendlySendError(err), code: err.code || 'SEND_FAILED' };
  }
}

function summarizeResults(results) {
  return {
    attempted: results.length,
    sent: results.filter((row) => row.status === 'sent').length,
    failed: results.filter((row) => row.status === 'failed').length,
    skipped: results.filter((row) => row.status === 'skipped').length,
  };
}

async function runConfig(config, { kind = 'both', testRecipient = '', force = false, now = new Date(), trigger = 'manual' } = {}) {
  const preview = await previewFollowups(config.environment, config.application_id, config);
  const results = [];
  const sendUpcoming = kind === 'both' || kind === 'upcoming';
  const sendDigest = kind === 'both' || kind === 'digest';
  const triggerSource = testRecipient ? 'test' : trigger;

  if (sendUpcoming && config.upcoming_enabled !== false) {
    const groups = groupByRecipient(preview.upcoming);
    for (const [recipient, items] of groups.entries()) {
      const pending = [];
      for (const item of items) {
        if (!force && !testRecipient && await alreadySent(config.config_id, 'upcoming', item.instance_id, item.followup_at, recipient)) {
          const skipped = {
            kind: 'upcoming',
            recipient,
            intended_recipient: recipient,
            instance_id: item.instance_id,
            status: 'skipped',
            reason: 'Already sent for this follow-up time.',
            subject: '',
          };
          await recordSend({
            config_id: config.config_id,
            kind: 'upcoming',
            instance_id: item.instance_id,
            followup_at: item.followup_at,
            recipient_email: recipient,
            intended_recipient: recipient,
            subject: '',
            status: 'skipped',
            error_message: skipped.reason,
            trigger_source: triggerSource,
            payload: { item },
          });
          results.push(skipped);
          continue;
        }
        pending.push(item);
      }
      if (!pending.length) continue;
      const mail = buildUpcomingMail(pending, config);
      const to = testRecipient || recipient;
      const sent = await sendMailSafe({ to, ...mail });
      for (const item of pending) {
        await recordSend({
          config_id: config.config_id,
          kind: testRecipient ? 'test' : 'upcoming',
          instance_id: item.instance_id,
          followup_at: item.followup_at,
          recipient_email: to,
          subject: mail.subject,
          status: sent.ok ? 'sent' : 'failed',
          error_message: sent.ok ? null : sent.error,
          trigger_source: triggerSource,
          intended_recipient: recipient,
          payload: { item, test: Boolean(testRecipient), intended_recipient: recipient },
        });
        results.push({
          kind: testRecipient ? 'test' : 'upcoming',
          recipient: to,
          intended_recipient: recipient,
          instance_id: item.instance_id,
          title: item.title,
          status: sent.ok ? 'sent' : 'failed',
          error: sent.ok ? null : sent.error,
          reason: sent.ok ? null : sent.error,
          subject: mail.subject,
        });
      }
    }
  }

  if (sendDigest && config.digest_enabled !== false) {
    const groups = groupByRecipient(preview.today);
    const day = istParts(now, config.timezone || DEFAULT_TZ).ymd;
    const digestStamp = `${day}T00:00:00+05:30`;
    for (const [recipient, items] of groups.entries()) {
      const mail = buildDigestMail(items, config, now);
      const to = testRecipient || recipient;
      const instanceId = `digest:${day}`;
      if (!force && !testRecipient && await alreadySent(config.config_id, 'digest', instanceId, digestStamp, recipient)) {
        const skipped = {
          kind: 'digest',
          recipient,
          intended_recipient: recipient,
          instance_id: instanceId,
          status: 'skipped',
          reason: 'Morning digest already sent today.',
          subject: mail.subject,
          count: items.length,
        };
        await recordSend({
          config_id: config.config_id,
          kind: 'digest',
          instance_id: instanceId,
          followup_at: digestStamp,
          recipient_email: recipient,
          intended_recipient: recipient,
          subject: mail.subject,
          status: 'skipped',
          error_message: skipped.reason,
          trigger_source: triggerSource,
          payload: { items },
        });
        results.push(skipped);
        continue;
      }
      const sent = await sendMailSafe({ to, ...mail });
      await recordSend({
        config_id: config.config_id,
        kind: testRecipient ? 'test' : 'digest',
        instance_id: testRecipient ? `test-digest:${day}:${recipient}` : instanceId,
        followup_at: digestStamp,
        recipient_email: to,
        intended_recipient: recipient,
        subject: mail.subject,
        status: sent.ok ? 'sent' : 'failed',
        error_message: sent.ok ? null : sent.error,
        trigger_source: triggerSource,
        payload: { items, test: Boolean(testRecipient), intended_recipient: recipient },
      });
      results.push({
        kind: testRecipient ? 'test' : 'digest',
        recipient: to,
        intended_recipient: recipient,
        instance_id: instanceId,
        status: sent.ok ? 'sent' : 'failed',
        error: sent.ok ? null : sent.error,
        reason: sent.ok ? null : sent.error,
        subject: mail.subject,
        count: items.length,
      });
    }
  }

  if (!results.length) {
    const emptyKind = kind === 'digest' ? 'digest' : 'upcoming';
    const reason = emptyKind === 'digest'
      ? 'No open follow-ups scheduled for today, so no digest email was sent.'
      : `No follow-ups in the next ${Number(config.reminder_minutes) || 30} minutes, so no reminder email was sent.`;
    await recordSend({
      config_id: config.config_id,
      kind: testRecipient ? 'test' : emptyKind,
      instance_id: `run:${emptyKind}:${now.toISOString()}`,
      followup_at: now.toISOString(),
      recipient_email: testRecipient || 'none',
      intended_recipient: testRecipient || 'none',
      subject: '',
      status: 'skipped',
      error_message: reason,
      trigger_source: triggerSource,
      payload: { empty: true, kind },
    });
    results.push({
      kind: testRecipient ? 'test' : emptyKind,
      recipient: testRecipient || 'none',
      status: 'skipped',
      reason,
      error: reason,
    });
  }

  const summary = summarizeResults(results);
  console.log(JSON.stringify({
    msg: 'followup reminder run',
    application_id: config.application_id,
    kind,
    trigger: triggerSource,
    ...summary,
  }));
  return { preview, results, summary };
}

async function runDueReminders({ now = new Date() } = {}) {
  if (!isDatabaseConfigured()) return { ran: 0, results: [] };
  const { rows } = await (await requirePool()).query(
    `SELECT * FROM engagement_reporting.followup_reminder_config WHERE enabled = true`,
  );
  const out = [];
  for (const raw of rows) {
    const config = normalizeFollowupConfig(raw);
    const kinds = [];
    if (config.upcoming_enabled) kinds.push('upcoming');
    if (config.digest_enabled && digestDue(config, now)) kinds.push('digest');
    for (const kind of kinds) {
      const result = await runConfig(config, { kind, now, trigger: 'poller' });
      out.push({ application_id: config.application_id, kind, ...result });
    }
  }
  return { ran: out.length, results: out };
}

async function listHistory(environment, applicationId, limit = 50) {
  const { rows } = await (await requirePool()).query(
    `SELECT s.*, c.application_id, c.environment
     FROM engagement_reporting.followup_reminder_send s
     JOIN engagement_reporting.followup_reminder_config c ON c.config_id = s.config_id
     WHERE ($1::text IS NULL OR c.environment = $1)
       AND ($2::text IS NULL OR c.application_id = $2)
     ORDER BY s.sent_at DESC
     LIMIT $3`,
    [environment || null, applicationId || null, Math.min(Math.max(Number(limit) || 50, 1), 200)],
  );
  return rows;
}

let pollerStarted = false;

function startFollowupReminderPoller() {
  if (pollerStarted) return;
  const enabled = process.env.FOLLOWUP_REMINDER_POLL;
  const shouldRun = enabled === 'true' || (enabled !== 'false' && process.env.NODE_ENV !== 'production');
  if (!shouldRun) return;
  pollerStarted = true;
  const intervalMs = Math.max(60_000, Number(process.env.FOLLOWUP_REMINDER_POLL_MS || 5 * 60 * 1000));
  const tick = async () => {
    try {
      const result = await runDueReminders();
      if (result.ran) {
        const failed = result.results.reduce((sum, row) => sum + ((row.summary && row.summary.failed) || 0), 0);
        console.log(JSON.stringify({ msg: 'followup reminders tick', ran: result.ran, failed }));
      }
    } catch (err) {
      console.error(JSON.stringify({ msg: 'followup reminders tick failed', error: err.message }));
    }
  };
  setTimeout(tick, 15_000);
  setInterval(tick, intervalMs);
  console.log(JSON.stringify({ msg: 'followup reminder poller started', interval_ms: intervalMs }));
}

module.exports = {
  DEFAULT_TZ,
  extractEmail,
  parseFollowupAt,
  classifyFollowups,
  mapFollowupRow,
  expandLeadFollowups,
  collectFollowupEvents,
  resolveRecipientEmail,
  isRgmlLead,
  isFollowupDatetimeField,
  normalizeFollowupConfig,
  suggestFieldMap,
  defaultConfig,
  buildUpcomingMail,
  buildDigestMail,
  pickMockFollowupItems,
  digestDue,
  loadConfig,
  listConfigs,
  saveConfig,
  listFields,
  previewFollowups,
  syncRgmlLeads,
  syncScheduledRgmlLeads,
  sendMockFollowupMail,
  runConfig,
  runDueReminders,
  listHistory,
  startFollowupReminderPoller,
};
