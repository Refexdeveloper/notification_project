#!/usr/bin/env node
'use strict';

/**
 * Scheduled-report KPIs from PostgreSQL engagement_cache.records.
 * Same card rules as count-live-today-kpis.js, without a Kissflow pull.
 */
const path = require('path');
const {
  loadStoredEngagementCache,
  recordProcessId,
  storedRecordAsRaw,
} = require('./load-stored-engagement-cache');
const { classifyTicketSource, emptySourceBuckets, bumpSource } = require('./itsm-ticket-source');
const { recordInEntityCodeScope, recordInPmRmcScope } = require('./entity-code');
const { itsmEntityMatchesFilter } = require('./itsm-entity-scope');

const TZ = 'Asia/Kolkata';
const ITSM_APP_ID = 'IT_Service_Management_A00';
const ENTITY_CODE_SPLIT_APPS = new Set(['EMS_001_A00', 'Project_Management_Tracker_A00']);

function currentApplicationId() {
  return process.env.APPLICATION_ID || process.env.ITSM_APP_ID || '';
}
function currentProcessId() {
  return process.env.PROCESS_ID || process.env.ITSM_PROCESS_ID || process.env.PM_PROCESS_ID || process.env.SOLAR_PROCESS_ID || '';
}
function currentEntityFilter() {
  return String(process.env.ENTITY_FILTER || '').trim();
}

function istDateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isTodayIst(value) {
  if (!value) return false;
  return istDateKey(value) === istDateKey(new Date());
}

function statusOf(record) {
  return String(record?.status || '').toLowerCase();
}

function isRejected(record) {
  const status = statusOf(record);
  const raw = String(record?.status_raw || '').toLowerCase();
  return status === 'rejected' || raw.includes('reject') || raw.includes('withdraw') || raw.includes('cancel');
}

function isClosed(record) {
  if (isRejected(record)) return false;
  const status = statusOf(record);
  if (status === 'closed' || status === 'completed' || status === 'done') return true;
  if (currentApplicationId() === ITSM_APP_ID) {
    const step = String(record?.current_step || '').toLowerCase();
    return step.includes('it tech reopen')
      || step.includes('reopen window')
      || step.includes('employee feedback')
      || (step.includes('ticket reopen') && !step.includes('reopened'));
  }
  return false;
}

function isOpen(record) {
  return !isRejected(record) && !isClosed(record);
}

function closedAt(record) {
  if (!isClosed(record)) return null;
  const step = String(record?.current_step || '').toLowerCase();
  const reopen = currentApplicationId() === ITSM_APP_ID && (
    step.includes('it tech reopen')
    || step.includes('reopen window')
    || step.includes('employee feedback')
  );
  if (reopen) return record.modified_at || record.closed_at || record.agent_closed_at || null;
  return record.closed_at || record.agent_closed_at || record.modified_at || null;
}

function entityMatches(record) {
  const applicationId = currentApplicationId();
  const processId = currentProcessId();
  const entityFilter = currentEntityFilter();
  const raw = storedRecordAsRaw(record);
  if (ENTITY_CODE_SPLIT_APPS.has(String(applicationId || ''))
    || String(applicationId || '') === 'Expense_and_Travel_Management_A00') {
    const scope = entityFilter.toLowerCase() === 'ril_rmc' ? 'ril_rmc' : 'common';
    if (applicationId === 'Project_Management_Tracker_A00') return recordInPmRmcScope(raw, scope);
    if (String(applicationId || '') === 'Expense_and_Travel_Management_A00' && scope === 'common') {
      if (!recordInEntityCodeScope(raw, 'common')) return false;
      if (!entityFilter || entityFilter === 'all' || entityFilter === '*') return true;
      const travelEntity = String(record.entity || record.company || record.entity_key || '').toLowerCase();
      return travelEntity.includes(entityFilter.toLowerCase());
    }
    return recordInEntityCodeScope(raw, scope);
  }
  if (!entityFilter || entityFilter === 'all' || entityFilter === '*') return true;
  const entity = String(record.entity || record.employee_entity || record.company || '').trim();
  if (!entity && entityFilter.toLowerCase() === 'refex') return true;
  if (applicationId === ITSM_APP_ID || /it_service|extrovis/i.test(String(processId || ''))) {
    return itsmEntityMatchesFilter(entity, entityFilter);
  }
  const token = entity.toLowerCase();
  const want = entityFilter.toLowerCase();
  return token === want || token.includes(want) || String(record.entity_key || '').toLowerCase() === want;
}

function processMatches(record) {
  const processId = currentProcessId();
  if (!processId) return true;
  const pid = recordProcessId(record);
  if (!pid) return true;
  return pid === processId || pid.toLowerCase() === processId.toLowerCase();
}

function bumpUser(map, key) {
  const id = String(key || '').trim();
  if (!id) return;
  map[id] = (map[id] || 0) + 1;
  map[id.toLowerCase()] = (map[id.toLowerCase()] || 0) + (id.toLowerCase() === id ? 0 : 1);
}

function isSapTicket(record) {
  if (record?.sap === true || record?.SAP === true) return true;
  const text = String(record?.sap ?? record?.SAP ?? '').trim().toLowerCase();
  return text === 'true' || text === 'yes' || text === '1';
}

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

function sapTeamIndex(record) {
  const email = String(record?.assignee_email || '').trim().toLowerCase();
  if (email) {
    const byEmail = SAP_TEAM.findIndex((agent) => agent.email === email);
    if (byEmail >= 0) return byEmail;
  }
  const name = String(record?.assigned_to || record?.closed_by || '').trim().toLowerCase().replace(/[\s._-]+/g, '');
  if (!name) return -1;
  return SAP_TEAM.findIndex((agent) => agent.name.toLowerCase().replace(/[\s._-]+/g, '') === name);
}

function countStoredTodayKpis(records) {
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
  const useExtrovisSap = /extrovis/i.test(String(currentProcessId() || ''));
  const sapCounts = SAP_TEAM.map((agent) => ({ ...agent, open: 0, closed: 0 }));
  let sapTickets = 0;
  let sapOpen = 0;
  let sapClosed = 0;
  let sapUnassignedOpen = 0;
  let sapUnassignedClosed = 0;

  for (const record of records || []) {
    if (!processMatches(record) || !entityMatches(record)) continue;
    scoped += 1;
    const raw = storedRecordAsRaw(record);
    const channel = record.source || classifyTicketSource(raw);
    bumpSource(sourceAll, channel);
    const personKey = record.assignee_id || record.assignee_email || record.assigned_to || record.closed_by || '';
    const sap = useExtrovisSap && isSapTicket(record);
    if (isOpen(record)) {
      openCount += 1;
      bumpSource(sourceOpen, channel);
      bumpUser(byUserOpen, record.assignee_id);
      bumpUser(byUserOpen, record.assigned_to);
      if (sap) {
        sapTickets += 1;
        sapOpen += 1;
        const index = sapTeamIndex(record);
        if (index >= 0) sapCounts[index].open += 1;
        else sapUnassignedOpen += 1;
      }
    } else if (isClosed(record)) {
      closedCount += 1;
      bumpUser(byUserClosed, record.assignee_id);
      bumpUser(byUserClosed, record.closed_by || record.assigned_to);
      if (sap) {
        sapTickets += 1;
        sapClosed += 1;
        const index = sapTeamIndex({
          ...record,
          assignee_email: record.assignee_email,
          assigned_to: record.closed_by || record.assigned_to,
        });
        if (index >= 0) sapCounts[index].closed += 1;
        else sapUnassignedClosed += 1;
      }
    }
    if (personKey) {
      const key = String(record.assignee_email || record.assignee_id || personKey).toLowerCase();
      if (!byUserPeople.has(key)) {
        byUserPeople.set(key, {
          id: record.assignee_id || '',
          email: record.assignee_email || '',
          name: record.closed_by || record.assigned_to || '',
          open: 0,
          closed: 0,
        });
      }
      const row = byUserPeople.get(key);
      if (isOpen(record)) row.open += 1;
      if (isClosed(record)) row.closed += 1;
    }
    if (isTodayIst(record.created_at) && (currentApplicationId() !== ITSM_APP_ID || isOpen(record))) {
      openedToday += 1;
      bumpSource(sourceOpenedToday, channel);
    }
    if (isClosed(record) && isTodayIst(closedAt(record))) closedToday += 1;
  }

  return {
    opened_today: openedToday,
    closed_today: closedToday,
    open_tickets: openCount,
    closed_tickets: closedCount,
    total_tickets: scoped,
    item_count: scoped,
    list_count: (records || []).length,
    entity_filter: currentEntityFilter() || null,
    process_id: currentProcessId() || null,
    source_all: sourceAll,
    source_open: sourceOpen,
    source_opened_today: sourceOpenedToday,
    by_user_open: byUserOpen,
    by_user_closed: byUserClosed,
    by_user_people: Array.from(byUserPeople.values()),
    sap_tickets: sapTickets,
    sap_open: sapOpen,
    sap_closed: sapClosed,
    sap_agents: useExtrovisSap
      ? [
        ...sapCounts
          .map(({ email, name, open, closed }) => ({ email, name, open, closed }))
          .sort((a, b) => (b.open + b.closed) - (a.open + a.closed) || a.name.localeCompare(b.name)),
        ...((sapUnassignedOpen + sapUnassignedClosed) > 0
          ? [{ email: '', name: 'Unassigned', open: sapUnassignedOpen, closed: sapUnassignedClosed }]
          : []),
      ]
      : [],
    data_source: 'engagement_cache',
  };
}

function main() {
  const applicationId = currentApplicationId();
  if (!applicationId) {
    console.error('APPLICATION_ID is required');
    process.exit(2);
  }
  const cache = loadStoredEngagementCache(applicationId);
  const records = Array.isArray(cache?.records) ? cache.records : [];
  if (!records.length) {
    console.error('No stored engagement_cache records');
    process.exit(1);
  }
  process.stdout.write(JSON.stringify(countStoredTodayKpis(records)));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { countStoredTodayKpis, isClosed, isOpen, closedAt };
