#!/usr/bin/env node
'use strict';

const { loadStoredEngagementCache, recordProcessId } = require('./load-stored-engagement-cache');
const { recordInEntityCodeScope } = require('./entity-code');

function entityMatches(record, entityFilter) {
  const filter = String(entityFilter || '').trim();
  const scope = filter.toLowerCase() === 'ril_rmc' ? 'ril_rmc' : 'common';
  const raw = {
    Entity: record.entity || '',
    entity: record.entity_key || record.entity || '',
    Entity_Code: record.entity_key || '',
    Company: record.company || record.company_name || '',
  };
  if (!recordInEntityCodeScope(raw, scope)) return false;
  if (!filter || filter.toLowerCase() === 'ril_rmc' || filter === 'all') return true;
  const token = `${record.entity || ''} ${record.company || ''} ${record.entity_key || ''}`.toLowerCase();
  return token.includes(filter.toLowerCase());
}

function hoursSince(value) {
  const ms = value ? Date.now() - new Date(value).getTime() : 0;
  return Math.max(0, Math.floor(ms / 3600000));
}

function daysSince(value) {
  return Math.floor(hoursSince(value) / 24);
}

function slaBreached(record) {
  if (!record.expected_at) return false;
  const deadline = new Date(record.expected_at).getTime();
  if (!Number.isFinite(deadline)) return false;
  const status = String(record.status || '').toLowerCase();
  if (status === 'open' || status === 'inprogress') return deadline < Date.now();
  const closed = record.closed_at || record.modified_at;
  return closed ? new Date(closed).getTime() > deadline : false;
}

function inDateRange(record, dateFrom, dateTo) {
  if (!dateFrom && !dateTo) return true;
  if (!record.created_at) return false;
  const created = new Date(record.created_at);
  if (Number.isNaN(created.getTime())) return false;
  const ist = new Date(created.getTime() + 5.5 * 60 * 60 * 1000);
  const key = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
  if (dateFrom && key < dateFrom) return false;
  if (dateTo && key > dateTo) return false;
  return true;
}

function buildStoredTravelSections(records, entityFilter, { dateFrom = '', dateTo = '' } = {}) {
  const scoped = (records || []).filter((record) => entityMatches(record, entityFilter) && inDateRange(record, dateFrom, dateTo));
  const pending = scoped
    .filter((record) => {
      const status = String(record.status || '').toLowerCase();
      return status === 'open' || status === 'inprogress';
    })
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
    .slice(0, 50)
    .map((record) => ({
      user_name: record.requested_by || record.assigned_to || 'Unknown',
      request_id: record.request_id || record.instance_id,
      process_status: record.status_raw || 'InProgress',
      pending_owner: record.assigned_to || record.current_step || '-',
      pending_step: record.current_step || '',
      pending_since: record.created_at || '',
      pending_days: daysSince(record.created_at),
      pending_hours: hoursSince(record.created_at),
      sla_status: record.expected_at ? (slaBreached(record) ? 'Breached' : 'Within SLA') : 'No SLA target',
    }));
  const sla = scoped
    .filter(slaBreached)
    .slice(0, 40)
    .map((record) => ({
      user_name: record.requested_by || record.assigned_to || 'Unknown',
      request_id: record.request_id || record.instance_id,
      process_status: record.status_raw || record.status || '',
      pending_days: daysSince(record.created_at),
      pending_hours: hoursSince(record.created_at),
    }));
  const slaOpen = scoped.filter((record) => {
    const status = String(record.status || '').toLowerCase();
    return (status === 'open' || status === 'inprogress') && slaBreached(record);
  }).length;
  const slaClosed = scoped.filter((record) => {
    const status = String(record.status || '').toLowerCase();
    return (status === 'closed' || status === 'completed') && slaBreached(record);
  }).length;
  return {
    pending,
    sla,
    sla_breached_open: slaOpen,
    sla_breached_closed: slaClosed,
    process_ids: [...new Set(scoped.map(recordProcessId).filter(Boolean))],
  };
}

function main() {
  const cache = loadStoredEngagementCache(process.env.APPLICATION_ID || 'Expense_and_Travel_Management_A00');
  process.stdout.write(JSON.stringify(buildStoredTravelSections(
    cache?.records || [],
    process.env.ENTITY_FILTER || '',
    { dateFrom: process.env.DATE_FROM || '', dateTo: process.env.DATE_TO || '' },
  )));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { buildStoredTravelSections };
