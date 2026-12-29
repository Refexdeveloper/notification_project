#!/usr/bin/env node
'use strict';

/**
 * ITSM SLA Breached Open/Closed from stored engagement_cache records.
 * Same Admin rule as count-itsm-sla-kpis.js, without a Kissflow report pull.
 */
const { loadStoredEngagementCache, recordProcessId } = require('./load-stored-engagement-cache');
const { itsmEntityMatchesFilter } = require('./itsm-entity-scope');

function currentProcessId() {
  return process.env.PROCESS_ID || process.env.ITSM_PROCESS_ID || '';
}
function currentEntityFilter() {
  return String(process.env.ENTITY_FILTER || '').trim();
}
function currentApplicationId() {
  return process.env.APPLICATION_ID || 'IT_Service_Management_A00';
}

function token(value) {
  return String(value || '').toLowerCase().replace(/[\s_-]+/g, '');
}

function isApprovalStep(step) {
  const value = String(step || '').toLowerCase();
  return /\bl1\b/.test(value) || /\bl2\b/.test(value)
    || value.includes('l1 approval') || value.includes('l2 approval')
    || value.includes('it manager approval') || value.includes('it head approval')
    || value.includes('approval') || value.includes('approver');
}

function isHold(step, stage) {
  const stepTok = token(step);
  const stageTok = token(stage);
  return stepTok === 'hold' || stepTok === 'onhold' || stageTok === 'hold' || stageTok === 'onhold';
}

function isExtrovisProcess(processId) {
  return /extrovis/i.test(String(processId || ''));
}

function pipelineOpen(record, processId) {
  const step = String(record.current_step || '');
  const stepLc = step.toLowerCase();
  const stepTok = token(step);
  if (isExtrovisProcess(processId) || /extrovis/i.test(recordProcessId(record))) {
    const pickup = stepLc.includes('it agent pickup') || stepLc.includes('it agent pick up');
    return !pickup && !stepLc.includes('reopen') && !stepLc.includes('employee feedback')
      && (stepLc.includes('solution') || stepLc.includes('dependency') || stepLc.includes('it agent'));
  }
  const processStatusAsStep = !stepTok
    || stepTok === 'inprogress' || stepTok === 'completed' || stepTok === 'complete'
    || stepTok === 'open';
  return processStatusAsStep
    || stepLc.includes('it tech') || stepLc.includes('tech support') || stepLc.includes('pickup')
    || stepLc.includes('pick up') || stepLc.includes('dependency') || stepLc.includes('it agent')
    || stepLc.includes('solution');
}

function liveStage(record) {
  if (isHold(record.current_step, record.form_status)) return false;
  const stage = token(record.form_status);
  if (!stage) return true;
  return stage === 'inprogress' || stage === 'open';
}

function slaMinutesOf(record) {
  return Number(record.closure_minutes || record.sla_minutes || record.tat_minutes || 0);
}

function countStoredItsmSla(records, { now = Date.now() } = {}) {
  const fyStartYear = (() => {
    const ist = new Date(now + 5.5 * 60 * 60 * 1000);
    const year = ist.getUTCFullYear();
    return ist.getUTCMonth() >= 3 ? year : year - 1;
  })();
  const fyFrom = Date.parse(`${fyStartYear}-04-01T00:00:00+05:30`);
  const fyTo = Date.parse(`${fyStartYear + 1}-04-01T00:00:00+05:30`);
  let open = 0;
  let closed = 0;
  const byUser = {};
  const processId = currentProcessId();
  const entityFilter = currentEntityFilter();
  const scoped = (records || []).filter((record) => {
    if (processId && recordProcessId(record) && recordProcessId(record) !== processId) return false;
    const entity = String(record.entity || record.employee_entity || '').trim();
    if (!entityFilter || entityFilter === 'all' || entityFilter === '*') return true;
    if (entityFilter.toLowerCase() === 'refex' && !/extrovis/i.test(processId)) return true;
    return itsmEntityMatchesFilter(entity, entityFilter);
  });

  for (const record of scoped) {
    const status = String(record.status || '').toLowerCase();
    const step = String(record.current_step || '');
    const ticketType = String(record.ticket_type || '').toLowerCase();
    const requestId = String(record.request_id || '').toLowerCase();
    const serviceOrIncident = !(ticketType.includes('change request') || requestId.startsWith('it-cr'))
      && (!ticketType || ticketType === '—' || ticketType.includes('service') || ticketType.includes('incident'));
    const breached = /breach/i.test(String(record.sla_breached || record.status_raw || ''));
    const closedRow = status === 'closed' || status === 'completed';
    const openRow = (status === 'open' || status === 'inprogress') && !isApprovalStep(step) && !isHold(step, record.form_status);
    if (closedRow && serviceOrIncident && breached) {
      const created = record.created_at ? new Date(record.created_at).getTime() : null;
      if (created == null || (created >= fyFrom && created < fyTo)) closed += 1;
      continue;
    }
    if (openRow && serviceOrIncident && pipelineOpen(record, processId) && liveStage(record)) {
      let openSla = breached;
      const slaMinutes = slaMinutesOf(record);
      const start = record.modified_at || record.created_at;
      if (!openSla && slaMinutes && start) {
        openSla = (now - new Date(start).getTime()) / 60000 > slaMinutes;
      }
      if (openSla) {
        open += 1;
        const key = String(record.assignee_id || record.assignee_email || '').trim();
        if (key) byUser[key] = (byUser[key] || 0) + 1;
      }
    }
  }

  return {
    sla_breached_open: open,
    sla_breached_closed: closed,
    by_user: byUser,
    rows: scoped.length,
    data_source: 'engagement_cache',
  };
}

function main() {
  const cache = loadStoredEngagementCache(currentApplicationId());
  const records = Array.isArray(cache?.records) ? cache.records : [];
  if (!records.length) {
    console.error('No stored engagement_cache records');
    process.exit(1);
  }
  process.stdout.write(JSON.stringify(countStoredItsmSla(records)));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { countStoredItsmSla };
