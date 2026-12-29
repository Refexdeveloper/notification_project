#!/usr/bin/env node
'use strict';

const { loadStoredEngagementCache, recordProcessId } = require('./load-stored-engagement-cache');
const { recordInEntityCodeScope, recordInPmRmcScope } = require('./entity-code');
const { itsmEntityMatchesFilter } = require('./itsm-entity-scope');

function daysPending(createdAt) {
  if (!createdAt) return null;
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return null;
  const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const createdIst = new Date(created.getTime() + 5.5 * 60 * 60 * 1000);
  const nowDay = Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate());
  const createdDay = Date.UTC(createdIst.getUTCFullYear(), createdIst.getUTCMonth(), createdIst.getUTCDate());
  return Math.max(0, Math.round((nowDay - createdDay) / 86400000));
}

function entityOk(record, applicationId, entityFilter) {
  const filter = String(entityFilter || '').trim();
  const raw = {
    Entity: record.entity || '',
    entity: record.entity || record.entity_key || '',
    Entity_Code: record.entity_key || '',
    Company: record.company || '',
    Project_ID: record.project_id || '',
  };
  if (applicationId === 'Project_Management_Tracker_A00' || applicationId === 'EMS_001_A00') {
    const scope = filter.toLowerCase() === 'ril_rmc' ? 'ril_rmc' : 'common';
    if (applicationId === 'Project_Management_Tracker_A00') return recordInPmRmcScope(raw, scope);
    return recordInEntityCodeScope(raw, scope);
  }
  if (applicationId === 'Expense_and_Travel_Management_A00') {
    const scope = filter.toLowerCase() === 'ril_rmc' ? 'ril_rmc' : 'common';
    if (!recordInEntityCodeScope(raw, scope)) return false;
    if (!filter || scope === 'ril_rmc' || filter === 'all' || filter === '*') return true;
    const travelEntity = String(record.entity || record.company || record.entity_key || '').toLowerCase();
    return travelEntity.includes(filter.toLowerCase());
  }
  if (!filter || filter === 'all' || filter === '*') return true;
  const entity = String(record.entity || record.employee_entity || record.company || '').trim();
  if (!entity && filter.toLowerCase() === 'refex') return true;
  if (applicationId === 'IT_Service_Management_A00') return itsmEntityMatchesFilter(entity, filter);
  return entity.toLowerCase().includes(filter.toLowerCase());
}

function buildStoredPendingDetail(records, { applicationId, processId, entityFilter } = {}) {
  return (records || [])
    .filter((record) => {
      const status = String(record.status || '').toLowerCase();
      if (status !== 'open' && status !== 'inprogress') return false;
      if (processId && recordProcessId(record) && recordProcessId(record) !== processId) return false;
      return entityOk(record, applicationId, entityFilter);
    })
    .map((record) => ({
      raised_by: record.requested_by || record.raised_by || '—',
      pending_with: record.assigned_to && record.assigned_to !== '—' ? record.assigned_to : '—',
      pending_step: record.current_step || '—',
      days_pending: daysPending(record.created_at),
    }))
    .sort((a, b) => Number(b.days_pending || 0) - Number(a.days_pending || 0))
    .slice(0, 200);
}

function main() {
  const applicationId = process.env.APPLICATION_ID || '';
  const cache = loadStoredEngagementCache(applicationId);
  const rows = buildStoredPendingDetail(cache?.records || [], {
    applicationId,
    processId: process.env.PROCESS_ID || '',
    entityFilter: process.env.ENTITY_FILTER || '',
  });
  process.stdout.write(JSON.stringify(rows));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(String(err.message || err));
    process.stdout.write('[]');
    process.exit(0);
  }
}

module.exports = { buildStoredPendingDetail };
