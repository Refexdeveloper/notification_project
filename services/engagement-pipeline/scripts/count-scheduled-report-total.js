#!/usr/bin/env node
'use strict';

/**
 * Scoped total for a scheduled report, from PostgreSQL engagement_cache.
 * Exit 0 with JSON. Exit 2 when the store cannot be counted (do not treat as zero).
 */
const {
  loadStoredEngagementCache,
  recordProcessId,
} = require('./load-stored-engagement-cache');
const { recordInEntityCodeScope, recordInPmRmcScope } = require('./entity-code');
const { itsmEntityMatchesFilter } = require('./itsm-entity-scope');

const ITSM_APP_ID = 'IT_Service_Management_A00';
const LEAD_APP_ID = 'Lead_Trcaker_A00';
const TRAVEL_APP_ID = 'Expense_and_Travel_Management_A00';
const PM_APP_ID = 'Project_Management_Tracker_A00';
const ENTITY_CODE_SPLIT_APPS = new Set(['EMS_001_A00', PM_APP_ID]);

function currentApplicationId() {
  return String(process.env.APPLICATION_ID || '').trim();
}
function currentProcessId() {
  return String(process.env.PROCESS_ID || process.env.ITSM_PROCESS_ID || '').trim();
}
function currentEntityFilter() {
  return String(process.env.ENTITY_FILTER || '').trim();
}
function currentWebsiteFilter() {
  return String(process.env.WEBSITE_FILTER || '').trim();
}
function travelProcessIds() {
  return String(process.env.TRAVEL_PROCESS_IDS || '')
    .split(/\s+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function normalizeWebsiteToken(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-]+/g, '');
}

function websiteOf(record) {
  return String(
    record?.website
    || record?.website_name
    || record?.Website_and_form
    || record?.company
    || '',
  ).trim();
}

function websiteMatches(leadWebsite, filter) {
  const w = String(leadWebsite || '').toLowerCase();
  const f = String(filter || '').trim().toLowerCase();
  if (!f) return false;
  if (!w) return false;
  if (w === f || w.includes(f) || f.includes(w)) return true;
  const wn = normalizeWebsiteToken(w);
  const fn = normalizeWebsiteToken(f);
  return Boolean(wn && fn && (wn === fn || wn.includes(fn) || fn.includes(wn)));
}

function entityMatches(record) {
  const applicationId = currentApplicationId();
  const processId = currentProcessId();
  const entityFilter = currentEntityFilter();
  if (ENTITY_CODE_SPLIT_APPS.has(applicationId) || applicationId === TRAVEL_APP_ID) {
    const scope = entityFilter.toLowerCase() === 'ril_rmc' ? 'ril_rmc' : 'common';
    if (applicationId === PM_APP_ID) return recordInPmRmcScope(record, scope);
    if (applicationId === TRAVEL_APP_ID && scope === 'common') {
      if (!recordInEntityCodeScope(record, 'common')) return false;
      if (!entityFilter || entityFilter === 'all' || entityFilter === '*') return true;
      const travelEntity = String(record.entity || record.company || record.entity_key || '').toLowerCase();
      return travelEntity.includes(entityFilter.toLowerCase());
    }
    return recordInEntityCodeScope(record, scope);
  }
  if (!entityFilter || entityFilter === 'all' || entityFilter === '*') return true;
  const entity = String(record.entity || record.employee_entity || record.company || '').trim();
  if (!entity && entityFilter.toLowerCase() === 'refex') return true;
  if (applicationId === ITSM_APP_ID || /it_service|extrovis/i.test(processId)) {
    return itsmEntityMatchesFilter(entity, entityFilter);
  }
  const token = entity.toLowerCase();
  const want = entityFilter.toLowerCase();
  return token === want || token.includes(want) || String(record.entity_key || '').toLowerCase() === want;
}

function processMatches(record) {
  const applicationId = currentApplicationId();
  const processId = currentProcessId();
  const pid = recordProcessId(record);
  if (applicationId === TRAVEL_APP_ID) {
    const allowed = travelProcessIds();
    if (!allowed.length) return true;
    if (!pid) return true;
    return allowed.some((id) => id === pid || id.toLowerCase() === pid.toLowerCase());
  }
  if (applicationId === ITSM_APP_ID && processId && processId !== 'Live_IT_Service_Request_A00') {
    if (!pid) return true;
    return pid === processId || pid.toLowerCase() === processId.toLowerCase();
  }
  return true;
}

function websiteFilterMatches(record) {
  if (currentApplicationId() !== LEAD_APP_ID) return true;
  return websiteMatches(websiteOf(record), currentWebsiteFilter());
}

function countScheduledReportTotal(records) {
  let total = 0;
  for (const record of records || []) {
    if (!processMatches(record) || !entityMatches(record) || !websiteFilterMatches(record)) continue;
    total += 1;
  }
  return {
    total,
    records: (records || []).length,
    application_id: currentApplicationId() || null,
    entity_filter: currentEntityFilter() || null,
    website_filter: currentWebsiteFilter() || null,
    process_id: currentProcessId() || null,
  };
}

function main() {
  const applicationId = currentApplicationId();
  if (!applicationId) {
    process.stderr.write('APPLICATION_ID is required\n');
    process.exit(2);
  }
  if (applicationId === LEAD_APP_ID && !currentWebsiteFilter()) {
    process.stderr.write('WEBSITE_FILTER is required for Lead Tracker\n');
    process.exit(2);
  }
  const cache = loadStoredEngagementCache(applicationId);
  if (!cache || !Array.isArray(cache.records)) {
    process.stderr.write('Stored engagement_cache records are missing\n');
    process.exit(2);
  }
  process.stdout.write(JSON.stringify(countScheduledReportTotal(cache.records)));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`${err.message || err}\n`);
    process.exit(2);
  }
}

module.exports = {
  countScheduledReportTotal,
  websiteMatches,
  entityMatches,
  processMatches,
};
