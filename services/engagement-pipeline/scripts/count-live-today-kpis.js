#!/usr/bin/env node
'use strict';

/**
 * Count OpenedToday / ClosedToday from live Kissflow process list (Lead Tracker style).
 *
 * ITSM Closed / Today Closed / Today Open match Admin All rules from
 * aasik_ITSM `kfITServiceDashboard.js` (isRefexServiceClosedTicket +
 * isDashboardRowClosedToday). No Me / My Team / Closed By filter.
 *
 * Env:
 *   KISSFLOW_ACCOUNT_ID, KISSFLOW_KEY (or KISSFLOW_KEY_ID), KISSFLOW_SECRET
 *   PROCESS_ID (required)
 *   APPLICATION_ID (optional — enables ITSM business-closed rules)
 *   ENTITY_FILTER (optional — e.g. Refex; empty = all entities)
 *   KISSFLOW_HOST (optional, default refexgroup.kissflow.com)
 *
 * Prints JSON: { opened_today, closed_today, open_tickets, closed_tickets, total_tickets, ... }
 */
const https = require('https');
const path = require('path');
const {
  classifyTicketSource,
  emptySourceBuckets,
  bumpSource,
} = require(path.join(__dirname, 'itsm-ticket-source.js'));
const { recordInEntityCodeScope, recordInPmRmcScope } = require(path.join(__dirname, 'entity-code'));
const {
  itsmEntityMatchesFilter,
  overlayExtrovisReportFields,
} = require(path.join(__dirname, 'itsm-entity-scope.js'));

const TZ = 'Asia/Kolkata';
const PAGE_SIZE = 100;
const MAX_PAGES = 1000;
const ITSM_APP_ID = 'IT_Service_Management_A00';

const host = (process.env.KISSFLOW_HOST || 'refexgroup.kissflow.com').replace(/^https?:\/\//, '');
const accountId = process.env.KISSFLOW_ACCOUNT_ID || '';
const keyId = process.env.KISSFLOW_KEY || process.env.KISSFLOW_KEY_ID || '';
const keySecret = process.env.KISSFLOW_SECRET || '';
const processId = process.env.PROCESS_ID || process.env.ITSM_PROCESS_ID || process.env.PM_PROCESS_ID || process.env.SOLAR_PROCESS_ID || '';
const applicationId = process.env.APPLICATION_ID || process.env.ITSM_APP_ID || '';
const entityFilter = String(process.env.ENTITY_FILTER || '').trim();

function istDateKey(date) {
  return date.toLocaleDateString('en-CA', { timeZone: TZ });
}

function isTodayIst(isoOrDate) {
  if (!isoOrDate) return false;
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return false;
  return istDateKey(d) === istDateKey(new Date());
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
  // Naive datetime → treat as IST wall clock
  const d = new Date(`${t.replace(' ', 'T')}+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function pickDateTime(obj, keys) {
  for (const key of keys) {
    const parsed = coerceKissflowDate(obj?.[key]);
    if (parsed) return parsed;
  }
  return null;
}

function pickEntity(raw) {
  const e = raw?.Entity;
  if (typeof e === 'string' && e.trim()) return e.trim();
  if (e && typeof e === 'object') {
    const name = e.Name || e.name || e.Value || e.v;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return '';
}

const ENTITY_CODE_SPLIT_APPS = new Set([
  'EMS_001_A00',
  'Project_Management_Tracker_A00',
]);

function entityMatches(raw) {
  if (ENTITY_CODE_SPLIT_APPS.has(String(applicationId || ''))) {
    const scope = String(entityFilter || '').trim().toLowerCase() === 'ril_rmc' ? 'ril_rmc' : 'common';
    if (String(applicationId) === 'Project_Management_Tracker_A00') return recordInPmRmcScope(raw, scope);
    return recordInEntityCodeScope(raw, scope);
  }
  if (!entityFilter || entityFilter === 'all' || entityFilter === '*') return true;
  const entity = pickEntity(raw);
  // Classic Refex report: include blank Entity (many live tickets omit the field).
  if (!entity && entityFilter.toLowerCase() === 'refex') return true;
  // Extrovis process entities (Extrovis / Kavis / Modepro) — token match like aasik.
  if (String(applicationId || '') === ITSM_APP_ID || /it_service|extrovis/i.test(String(processId || ''))) {
    return itsmEntityMatchesFilter(entity, entityFilter);
  }
  return entity.toLowerCase() === entityFilter.toLowerCase();
}

function normalizeStatus(raw) {
  return String(raw?._status || raw?.Status || raw?.process_status || '').trim();
}

function statusToken(raw) {
  return normalizeStatus(raw).toLowerCase().replace(/[\s_-]+/g, '');
}

function currentStep(raw) {
  return String(raw?._current_step || raw?.Current_Step || '').trim();
}

function stepLower(raw) {
  return currentStep(raw).toLowerCase();
}

/** Rejected ≠ Closed (dashboard isRefexServiceRejectedTicket). */
function isItsmRejected(raw) {
  const candidates = [
    raw?._status,
    raw?.Status,
    raw?.systemStatus,
    raw?.Statu_1,
    raw?.Validation,
    raw?.Status_Validation,
  ];
  for (const value of candidates) {
    const token = String(value || '')
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
    if (token === 'rejected' || token === 'reject' || token === 'declined') return true;
  }
  return false;
}

function isItsmCancelled(raw) {
  const candidates = [raw?.Statu_1, raw?.Validation, raw?.Status_Validation, raw?.Status, raw?._status];
  for (const value of candidates) {
    const token = String(value || '')
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
    if (token === 'cancelled' || token === 'canceled') return true;
  }
  return false;
}

/**
 * Reopen hold step — Refex IT Tech Reopen / Extrovis ReOpen Window / Employee Feedback.
 * Mirrors aasik_ITSM isEmployeeApprovalRefexStep (step-name path only).
 */
function isItsmReopenHoldStep(raw) {
  const token = statusToken(raw);
  if (token === 'completed' || token === 'complete' || token === 'withdrawn') return false;
  const step = stepLower(raw);
  if (!step) return false;
  if (
    step.includes('it agent pickup') ||
    step.includes('it agent pick up') ||
    step.includes('it agent solution') ||
    (step.includes('tech support') && !step.includes('reopen')) ||
    step === 'it tech' ||
    step.includes('dependency')
  ) {
    return false;
  }
  return (
    step === 'it tech reopen' ||
    step.includes('it tech reopen') ||
    step === 'reopen window' ||
    step.includes('reopen window') ||
    step.includes('employee feedback') ||
    step.includes('employee verification') ||
    step === 'ticket reopen' ||
    (step.includes('ticket reopen') && !step.includes('reopened'))
  );
}

/** Kissflow process Completed only — not Statu_1 / Validation Closed. */
function isItsmProcessCompleted(raw) {
  const token = statusToken(raw);
  if (token === 'completed' || token === 'complete') return true;
  if (token === 'inprogress' || token === 'pending' || token === 'draft' || token === 'assigned') {
    return false;
  }
  if (token === 'open' || token === 'closed' || token === 'close') return false;
  const step = stepLower(raw).replace(/[\s_-]+/g, '');
  return step === 'completed' || step === 'complete';
}

/**
 * Admin All Closed KPI — aasik_ITSM isRefexServiceClosedTicket.
 * No Closed By / Me filter.
 */
function isItsmBusinessClosed(raw) {
  if (isItsmRejected(raw)) return false;
  if (isItsmReopenHoldStep(raw)) return true;
  return isItsmProcessCompleted(raw);
}

/** Base Open — not Closed, not Rejected, not Cancelled. */
function isItsmBusinessOpen(raw) {
  if (isItsmRejected(raw)) return false;
  if (isItsmBusinessClosed(raw)) return false;
  if (isItsmCancelled(raw)) return false;
  return true;
}

function isBusinessOpen(raw) {
  if (applicationId === ITSM_APP_ID) return isItsmBusinessOpen(raw);
  return normalizeStatus(raw) === 'InProgress';
}

function isBusinessClosed(raw) {
  if (applicationId === ITSM_APP_ID) return isItsmBusinessClosed(raw);
  const status = normalizeStatus(raw);
  const lead = String(raw?.Lead_Status || raw?.Status || '').toLowerCase().trim();
  return (
    status === 'Completed' ||
    status === 'Closed' ||
    lead === 'close' ||
    lead === 'closed' ||
    lead === 'completed' ||
    lead === 'done'
  );
}

function itemCreatedAt(raw) {
  return pickDateTime(raw, [
    '_created_at',
    'Requested_Date',
    'Requester_Date__Time',
    '_submitted_at',
    'CreatedAt',
    'Created_On',
  ]);
}

/**
 * Closed-at — aasik_ITSM getRefexClosedAtRaw:
 * reopen hold prefers _modified_at; Completed prefers explicit closed/completed then modified.
 */
function itemCompletedAt(raw) {
  if (applicationId === ITSM_APP_ID) {
    if (!isItsmBusinessClosed(raw)) return null;
    if (isItsmReopenHoldStep(raw)) {
      return (
        pickDateTime(raw, ['_modified_at']) ||
        pickDateTime(raw, ['_completed_at', '_closed_at', 'Completed_On', 'Closed_On', 'Completed_Date', 'Closed_Date'])
      );
    }
    return (
      pickDateTime(raw, [
        '_completed_at',
        '_closed_at',
        'Completed_On',
        'Closed_On',
        'Completed_Date',
        'Closed_Date',
      ]) || pickDateTime(raw, ['_modified_at'])
    );
  }
  const explicit = pickDateTime(raw, [
    '_completed_at',
    '_closed_at',
    'Completed_On',
    'Closed_On',
    'Completed_Date',
    'Closed_Date',
  ]);
  if (explicit) return explicit;
  if (!isBusinessClosed(raw)) return null;
  return pickDateTime(raw, ['_modified_at']);
}

/** Today Open (dashboard): created today and still in flight. */
function isOpenedToday(raw) {
  if (!isTodayIst(itemCreatedAt(raw))) return false;
  if (applicationId === ITSM_APP_ID) return isItsmBusinessOpen(raw);
  return true;
}

/** Today Closed (dashboard): Closed KPI + closed today. */
function isClosedToday(raw) {
  if (!isBusinessClosed(raw)) return false;
  return isTodayIst(itemCompletedAt(raw));
}

function httpsGetJson(path, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: host,
        path,
        method: 'GET',
        headers: {
          'X-Access-Key-Id': keyId,
          'X-Access-Key-Secret': keySecret,
          Accept: 'application/json',
        },
        timeout: timeoutMs,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new Error(`Kissflow HTTP ${res.statusCode} for ${path}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`timeout ${path}`));
    });
    req.end();
  });
}

function extractArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.Data)) return payload.Data;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.Items)) return payload.Items;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

async function fetchAllItems() {
  const all = [];
  // Extrovis-family process: use All_tickets report (same as SLA / aasik dashboards).
  // Admin get-all-items hangs under load and blocked Modepro/Kavis/Extrovis email sends.
  const useExtrovisReport = /extrovis/i.test(processId);
  const reportId = useExtrovisReport ? 'All_tickets_A00' : '';
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const path = useExtrovisReport
      ? `/process-report/2/${encodeURIComponent(accountId)}/${encodeURIComponent(processId)}/${encodeURIComponent(reportId)}?page_number=${page}&page_size=${PAGE_SIZE}&_application_id=${encodeURIComponent(ITSM_APP_ID)}`
      : `/process/2/${encodeURIComponent(accountId)}/admin/${encodeURIComponent(processId)}/item?page_number=${page}&page_size=${PAGE_SIZE}&apply_preference=false`;
    const payload = await httpsGetJson(path);
    const batch = extractArray(payload);
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return all;
}

function looksLikeKissflowUserId(value) {
  const text = String(value || '').trim();
  if (!text) return false;
  if (/^[Uu][Ss][A-Za-z0-9_-]{6,}$/.test(text)) return true;
  if (/^[A-Za-z]{2}-[\w-]{6,}$/.test(text)) return true;
  return false;
}

function visiblePersonName(name) {
  const text = String(name || '').trim();
  if (!text || looksLikeKissflowUserId(text) || text.includes('@')) return '';
  if (!/[A-Za-z]{2,}/.test(text)) return '';
  return text;
}

function firstPopulatedField(raw, keys) {
  for (const key of keys) {
    const field = raw?.[key];
    if (field == null || field === '') continue;
    if (Array.isArray(field) && field.length === 0) continue;
    return field;
  }
  return null;
}

function peopleFromField(field) {
  if (field == null || field === '') return [];
  if (typeof field === 'string' || typeof field === 'number') {
    const name = visiblePersonName(field);
    return name ? [{ id: '', email: '', name }] : [];
  }
  const list = Array.isArray(field) ? field : [field];
  const people = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const kind = String(entry.Kind || entry.kind || 'User').toLowerCase();
    if (kind && kind !== 'user') continue;
    const id = String(entry._id || entry.id || '').trim();
    const email = String(entry.Email || entry.email || '').trim().toLowerCase();
    const name = visiblePersonName(entry.Name || entry.name || '');
    if (!id && !email && !name) continue;
    people.push({ id, email, name });
  }
  return people;
}

/** MIS open attribution: live assignee User principals (id + email + display name). */
function assigneePeople(raw, extrovisReport) {
  if (!extrovisReport) {
    const field = raw?._current_assigned_to
      || raw?.Assigned_To
      || raw?.Assignee
      || raw?.Column_Vz3Y600Rds
      || null;
    return peopleFromField(field);
  }
  // All_tickets_A00 keeps the assignee on these columns when `_current_assigned_to` is empty.
  return peopleFromField(firstPopulatedField(raw, [
    '_current_assigned_to',
    'Assigned_To',
    'Assignee',
    'Column_7Fn1867jLF',
    'Column_9uwhycudkA',
  ]));
}

function assigneeKeys(raw) {
  return assigneePeople(raw, false).flatMap((person) => [person.id, person.email].filter(Boolean));
}

/** Mailbox and system actors. IT Helpdesk is the shared Refex mailbox, not an agent. */
function isNonHumanItsmPerson(name, email) {
  const token = String(name || '').toLowerCase().replace(/[\s._-]+/g, '');
  const mail = String(email || '').trim().toLowerCase();
  if (mail === 'helpdesk@refex.co.in' || mail.startsWith('helpdesk@')) return true;
  if (!token) return false;
  return token === 'ithelpdesk'
    || token === 'itsm'
    || token === 'itsmsa'
    || token.startsWith('itsmbot')
    || token === 'itsmserviceaccount'
    || token === 'bot'
    || token.endsWith('bot')
    || token.includes('automation')
    || token.includes('autoclose')
    || token === 'itagents'
    || token === 'itagentsextrovis'
    || token === 'firstapprover'
    || token === 'firstapproverextrovis';
}

function humanPeople(field) {
  return peopleFromField(field).filter((person) => !isNonHumanItsmPerson(person.name, person.email));
}

const SOLVER_STEP_NAME = /it tech support|it agent solution/i;

/** Human who completed IT Tech Support / IT Agent Solution. Skips pickup, bots, and IT Helpdesk. */
function solverPeopleFromSteps(raw) {
  const found = [];
  const keys = [
    'IT Tech Support',
    'IT Agent Solution',
    'IT Tech Support After Dependency',
    'IT Agent Solution After Dependency',
    'IT__Agent_Solution',
    'It_Agent_Solution',
    'Column_M6Lo8-DcO7',
    'Column_PdcW660jHk',
    'Column_tW6JKl_LzQ',
    'Column_GalsKhjIfg',
    'Column_0XG6fyWN7c',
    'Column_JliIS4CsP9',
    'Column_KaubOsozAz',
    'Column_qr_9gP_vE5',
  ];
  for (const key of keys) {
    const entries = Array.isArray(raw?.[key]) ? raw[key] : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      if (/skip/i.test(String(entry.Status || entry._status || ''))) continue;
      const people = humanPeople(entry.ActedBy || entry.Acted_By);
      if (people.length) found.push(people[0]);
    }
  }
  return found.length ? [found[found.length - 1]] : [];
}

/**
 * Same solver rule on the Kissflow /progress payload (list items omit the step activity).
 * IT Tech Support / IT Agent Solution wins. When that step was skipped, the human who
 * completed the IT Tech step is the agent. IT Tech Reopen is the bot auto-close.
 */
function solverFromProgress(progress) {
  const solvers = [];
  const techActors = [];
  function walk(steps) {
    for (const step of steps || []) {
      if (!step || typeof step !== 'object') continue;
      const name = String(step.Name || '').trim();
      const status = String(step._status || step.Status || '');
      const skipped = /skip/i.test(status);
      const people = skipped ? [] : humanPeople(step.ActedBy);
      if (people.length && SOLVER_STEP_NAME.test(name)) solvers.push(people[0]);
      if (people.length && name.toLowerCase() === 'it tech') techActors.push(people[0]);
      if (step.Process && Array.isArray(step.Process.Steps)) walk(step.Process.Steps);
      if (Array.isArray(step.Steps)) walk(step.Steps);
    }
  }
  walk(progress?.Steps);
  if (solvers.length) return [solvers[solvers.length - 1]];
  return techActors.length ? [techActors[techActors.length - 1]] : [];
}

/**
 * MIS closed attribution: the human IT agent who solved the ticket.
 * ActedBy on the solution step wins over Closed By when Closed By is a bot.
 */
function closerPeople(raw) {
  const fromSteps = solverPeopleFromSteps(raw);
  if (fromSteps.length) return fromSteps;
  const candidates = [
    raw?.Closed_By,
    raw?.ClosedBy,
    raw?.Resolved_By,
    raw?.Completed_By,
  ];
  for (const field of candidates) {
    const people = humanPeople(field);
    if (people.length) return people;
  }
  return [];
}

/** SAP = Yes on All_tickets_A00 (Column_l8-JThY4eN). Same flag as aasik_ITSM. */
function isSapTicket(raw) {
  const value = raw?.sap ?? raw?.['Column_l8-JThY4eN'] ?? raw?.SAP;
  if (value === true || value === 1) return true;
  const text = String(value ?? '').trim().toLowerCase();
  return text === 'true' || text === 'yes' || text === '1';
}

/** Extrovis SAP team. Emails match aasik_ITSM EXTROVIS_AGENT_SAP_TEAM_EMAILS. */
const SAP_TEAM = [
  { email: 'kishore.yepuri@extrovis.com', name: 'Kishore Yepuri' },
  { email: 'chandana.metikala@refexls.com', name: 'Chandana Metikala' },
  { email: 'sarwar.syed@refexls.com', name: 'Sarwar Syed' },
  { email: 'sumeet.dongre@refexls.com', name: 'Sumeet Dongre' },
  { email: 'chinmayee.maharana@refexls.com', name: 'Chinmayee Maharana' },
  { email: 'prasad.mandula@bs.nttdata.com', name: 'Prasad Mandula' },
  { email: 'naveenkumar.thumukunta@refexls.com', name: 'Naveenkumar Thumukunta' },
  { email: 'tanuja.villa@refexls.com', name: 'Tanuja Villa' },
  { email: 'anusha.shyamala@refexls.com', name: 'Anusha Shyamala' },
  { email: 'karthikeyasrivasthav.annaluru@refexls.com', name: 'Karthikeya Sri Vasthav Annaluru' },
  { email: 'nithyasree.pa@refexls.com', name: 'Nithyasree PA' },
  { email: 'seshasaiprasanna.kandikuppa@refexls.com', name: 'Sesha Sai Prasanna Kandikuppa' },
  { email: 'waliullah.md@refexls.com', name: 'Waliullah Md' },
  { email: 'venugopalareddy.yerreddu@refexls.com', name: 'Venugopala Reddy Yerreddu' },
  { email: 'ganesh11.sable@refexls.com', name: 'Ganesh Sable' },
  { email: 'vishnu.vishwanadh@refexls.com', name: 'Vishnu Vishwanadh' },
  { email: 'naveen.gudla@refexls.com', name: 'Naveen Gudla' },
];

function sapTeamIndex(person) {
  const email = String(person?.email || '').trim().toLowerCase();
  if (email) {
    const byEmail = SAP_TEAM.findIndex((agent) => agent.email === email);
    if (byEmail >= 0) return byEmail;
  }
  const name = String(person?.name || '').toLowerCase().replace(/[\s._-]+/g, '');
  if (!name) return -1;
  return SAP_TEAM.findIndex((agent) => agent.name.toLowerCase().replace(/[\s._-]+/g, '') === name);
}

function closerKeys(raw) {
  return closerPeople(raw).flatMap((person) => [person.id, person.email].filter(Boolean));
}

function bumpUserMap(map, people) {
  for (const person of people) {
    const keys = [person.id, person.email, String(person.name || '').trim().toLowerCase()].filter(Boolean);
    for (const key of keys) {
      map[key] = (map[key] || 0) + 1;
    }
  }
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        out[index] = await fn(items[index]);
      } catch {
        out[index] = null;
      }
    }
  });
  await Promise.all(workers);
  return out;
}

async function main() {
  if (!accountId || !keyId || !keySecret || !processId) {
    console.error('Missing KISSFLOW creds or PROCESS_ID');
    process.exit(2);
  }
  const items = await fetchAllItems();
  const useExtrovisReport = /extrovis/i.test(processId);
  let openedToday = 0;
  let closedToday = 0;
  let openCount = 0;
  let closedCount = 0;
  let scoped = 0;
  const sourceAll = emptySourceBuckets();
  const sourceOpen = emptySourceBuckets();
  const sourceOpenedToday = emptySourceBuckets();
  const byUserOpen = {};
  const byUserClosed = {};
  const byUserPeople = new Map();
  const countItsmUsers = applicationId === ITSM_APP_ID || /it_service|extrovis/i.test(String(processId || ''));
  const pendingSolver = [];
  const sapCounts = SAP_TEAM.map((agent) => ({ ...agent, open: 0, closed: 0 }));
  let sapTickets = 0;
  let sapOpen = 0;
  let sapClosed = 0;
  let sapUnassignedOpen = 0;
  let sapUnassignedClosed = 0;
  function addSap(people, bucket) {
    let matched = false;
    for (const person of people) {
      const index = sapTeamIndex(person);
      if (index < 0) continue;
      sapCounts[index][bucket] += 1;
      matched = true;
      break;
    }
    if (!matched) {
      if (bucket === 'open') sapUnassignedOpen += 1;
      else sapUnassignedClosed += 1;
    }
  }
  function rememberPeople(people, bucket) {
    for (const person of people) {
      const key = person.email || person.id || person.name.toLowerCase();
      if (!key) continue;
      if (!byUserPeople.has(key)) {
        byUserPeople.set(key, { id: person.id, email: person.email, name: person.name, open: 0, closed: 0 });
      }
      const row = byUserPeople.get(key);
      if (person.name && !row.name) row.name = person.name;
      if (person.email && !row.email) row.email = person.email;
      if (person.id && !row.id) row.id = person.id;
      row[bucket] += 1;
    }
  }
  for (const item of items) {
    const raw = useExtrovisReport ? overlayExtrovisReportFields(item) : item;
    if (!entityMatches(raw)) continue;
    scoped += 1;
    const channel = classifyTicketSource(raw);
    bumpSource(sourceAll, channel);
    const sap = useExtrovisReport && isSapTicket(raw);
    if (isBusinessOpen(raw)) {
      openCount += 1;
      bumpSource(sourceOpen, channel);
      const people = countItsmUsers
        ? assigneePeople(raw, useExtrovisReport).filter((person) => !isNonHumanItsmPerson(person.name, person.email))
        : [];
      if (countItsmUsers) {
        bumpUserMap(byUserOpen, people);
        rememberPeople(people, 'open');
      }
      if (sap) {
        sapTickets += 1;
        sapOpen += 1;
        addSap(people, 'open');
      }
    } else if (isBusinessClosed(raw)) {
      closedCount += 1;
      const people = countItsmUsers ? closerPeople(raw) : [];
      if (countItsmUsers) {
        if (people.length) {
          bumpUserMap(byUserClosed, people);
          rememberPeople(people, 'closed');
        } else if (raw?._id) {
          pendingSolver.push(raw);
        }
      }
      if (sap) {
        sapTickets += 1;
        sapClosed += 1;
        raw.__sapClosed = true;
        if (people.length) addSap(people, 'closed');
        else if (raw?._id) raw.__sapNeedsSolver = true;
        else addSap([], 'closed');
      }
    }
    if (isOpenedToday(raw)) {
      openedToday += 1;
      bumpSource(sourceOpenedToday, channel);
    }
    if (isClosedToday(raw)) closedToday += 1;
  }
  let solverLookups = 0;
  let solverHits = 0;
  if (countItsmUsers && pendingSolver.length) {
    const solverDeadline = Date.now() + 360000;
    const solved = await mapPool(pendingSolver, 16, async (raw) => {
      if (Date.now() > solverDeadline) return [];
      const progress = await httpsGetJson(
        `/process/2/${encodeURIComponent(accountId)}/${encodeURIComponent(processId)}/${encodeURIComponent(raw._id)}/progress`,
        8000,
      );
      return solverFromProgress(progress);
    });
    solverLookups = pendingSolver.length;
    pendingSolver.forEach((raw, index) => {
      const people = Array.isArray(solved[index]) ? solved[index] : [];
      if (people.length) {
        solverHits += 1;
        bumpUserMap(byUserClosed, people);
        rememberPeople(people, 'closed');
      }
      if (raw.__sapNeedsSolver) addSap(people, 'closed');
    });
  }
  const sapAgents = sapCounts
    .map(({ email, name, open, closed }) => ({ email, name, open, closed }))
    .sort((a, b) => (b.open + b.closed) - (a.open + a.closed) || a.name.localeCompare(b.name));
  if (sapUnassignedOpen + sapUnassignedClosed > 0) {
    sapAgents.push({
      email: '',
      name: 'Unassigned',
      open: sapUnassignedOpen,
      closed: sapUnassignedClosed,
    });
  }
  process.stdout.write(
    JSON.stringify({
      opened_today: openedToday,
      closed_today: closedToday,
      open_tickets: openCount,
      closed_tickets: closedCount,
      total_tickets: scoped,
      item_count: scoped,
      list_count: items.length,
      entity_filter: entityFilter || null,
      process_id: processId,
      source_all: sourceAll,
      source_open: sourceOpen,
      source_opened_today: sourceOpenedToday,
      by_user_open: byUserOpen,
      by_user_closed: byUserClosed,
      by_user_people: Array.from(byUserPeople.values()),
      solver_lookups: solverLookups,
      solver_hits: solverHits,
      sap_tickets: sapTickets,
      sap_open: sapOpen,
      sap_closed: sapClosed,
      sap_agents: useExtrovisReport ? sapAgents : [],
    }),
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}

module.exports = {
  assigneePeople,
  closerPeople,
  solverFromProgress,
  isSapTicket,
  isNonHumanItsmPerson,
  visiblePersonName,
};
