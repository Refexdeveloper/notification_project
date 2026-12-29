#!/usr/bin/env node
'use strict';

const { loadStoredEngagementCache, recordProcessId } = require('./load-stored-engagement-cache');
const { recordInEntityCodeScope } = require('./entity-code');

function countStoredDeadlineSla(records, { processId = '', entityFilter = '', now = Date.now() } = {}) {
  const filter = String(entityFilter || '').trim().toLowerCase();
  const scope = filter === 'ril_rmc' ? 'ril_rmc' : 'common';
  let breached = 0;
  for (const record of records || []) {
    const status = String(record.status || '').toLowerCase();
    if (status !== 'open' && status !== 'inprogress') continue;
    if (processId && recordProcessId(record) && recordProcessId(record) !== processId) continue;
    if (!recordInEntityCodeScope({
      Entity: record.entity || '',
      entity: record.entity_key || record.entity || '',
      Entity_Code: record.entity_key || '',
      Company: record.company || '',
    }, scope)) continue;
    const deadline = record.expected_at ? new Date(record.expected_at).getTime() : NaN;
    if (Number.isFinite(deadline) && deadline < now) breached += 1;
  }
  return { sla_breached: breached, data_source: 'engagement_cache' };
}

function main() {
  const cache = loadStoredEngagementCache(process.env.APPLICATION_ID || '');
  const result = countStoredDeadlineSla(cache?.records || [], {
    processId: process.env.PROCESS_ID || '',
    entityFilter: process.env.ENTITY_FILTER || '',
  });
  process.stdout.write(JSON.stringify(result));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { countStoredDeadlineSla };
