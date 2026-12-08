'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  pickItsmRequestId,
  normalizeItsmCachedRequestId,
  buildLiveRecordRows,
  serializeRecordItem,
} = require('./appRecords');
const { preferFresherEngagementShape } = require('./engagementCache');

test('pickItsmRequestId prefers Column Request ID over bare _request_number', () => {
  assert.equal(pickItsmRequestId({
    _id: 'PkDzONdlXZiJ',
    _request_number: '376',
    Column_mounmTXexo: 'IT-SR-376',
  }), 'IT-SR-376');

  assert.equal(pickItsmRequestId({
    _id: 'PkDzONdlXZiJ',
    _request_number: 344,
    Request_Type: 'Incident',
  }), 'IT-IC-344');

  assert.equal(pickItsmRequestId({
    _id: 'PkDzONdlXZiJ',
    _request_number: '332',
    Ticket_Type: 'Service Request',
  }), 'IT-SR-332');
});

test('normalizeItsmCachedRequestId upgrades bare digits on cached rows', () => {
  assert.equal(normalizeItsmCachedRequestId({ request_id: '376', ticket_type: 'Incident' }), 'IT-IC-376');
  assert.equal(normalizeItsmCachedRequestId({ request_id: 'IT-SR-1' }), 'IT-SR-1');
});

test('buildLiveRecordRows + serializeRecordItem emit IT- request ids for ITSM', () => {
  const rows = buildLiveRecordRows([{
    _id: 'PkDzONdlXZiJ',
    _process_id: 'Live_IT_Service_Request_A00',
    _request_number: '376',
    Request_Type: 'Service Request',
    _status: 'InProgress',
    _created_at: '2026-12-01T00:00:00Z',
  }], 'IT_Service_Management_A00');
  assert.equal(rows[0].request_id, 'IT-SR-376');
  const serialized = serializeRecordItem(rows[0], { itsm: true });
  assert.equal(serialized.request_id, 'IT-SR-376');
});

test('preferFresherEngagementShape picks live cache over stale mirror', () => {
  const cache = {
    fetched_at: '2026-12-08T05:36:32.018Z',
    records: [{ id: 'a' }, { id: 'b' }],
  };
  const mirror = {
    fetched_at: '2026-12-02T07:37:53.996Z',
    data_source: 'kissflow_mirror',
    records: [{ id: 'old' }],
  };
  const chosen = preferFresherEngagementShape(cache, mirror, { allowStaleCache: true });
  assert.equal(chosen, cache);
});
