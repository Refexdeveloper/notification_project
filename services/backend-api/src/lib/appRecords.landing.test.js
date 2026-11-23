'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ENGAGEMENT_RECORDS_SCHEMA_VERSION } = require('./engagementCache');
const {
  loadKissflowRecords,
  primeItsmReportCloserCache,
  extractItsmCloserMeta,
  assigneeMetaFromRaw,
  applyItsmMisExtras,
} = require('./appRecords');

test('landing records return engagement cache without extra snapshot SQL', async () => {
  const sql = [];
  const pool = {
    async query(text) {
      sql.push(String(text));
      return {
        rows: [{
          source_payload: {
            engagement_cache: {
              fetched_at: new Date().toISOString(),
              items: [],
              records_schema_version: ENGAGEMENT_RECORDS_SCHEMA_VERSION,
              records: [
                {
                  id: 'rec-1',
                  request_id: 'TRReq-1',
                  subject: 'Chennai trip',
                  status: 'open',
                  process_id: 'Travel_Management_A02',
                  company_name: 'Refex Industries Limited',
                  created_at: '2026-10-01T10:00:00Z',
                },
                {
                  id: 'rec-2',
                  request_id: 'IT-2',
                  subject: 'VPN',
                  status: 'closed',
                  process_id: 'Live_IT_Service_Request_A00',
                  company_name: 'Refex Industries Limited',
                  created_at: '2026-10-02T10:00:00Z',
                },
              ],
            },
          },
        }],
      };
    },
  };

  const travel = await loadKissflowRecords(pool, {
    environment: 'production',
    applicationId: 'Expense_and_Travel_Management_A00',
    limit: 50,
    offset: 0,
  });
  assert.equal(travel.items.length, 2);
  assert.equal(travel.data_source, 'live_cache');
  // engagement_cache + optional snapshot_at freshness check — never heavy item overlay.
  assert.ok(sql.length >= 1 && sql.length <= 2, `expected 1–2 SQL calls, got ${sql.length}`);
  assert.match(sql[0], /engagement_reporting\.application/);
  assert.doesNotMatch(sql.join('\n'), /i\.instance_id = ANY|overlayTravelDetailsFromDb/i);
});

test('ITSM landing overlays Closed By from process-report closer cache', async () => {
  const extras = new Map();
  extras.set('it-2', { closed_by: 'Sakthivel' });
  extras.set('IT-SR-2', { closed_by: 'Sakthivel' });
  primeItsmReportCloserCache('production', extras);

  const sql = [];
  const pool = {
    async query(text) {
      sql.push(String(text));
      return {
        rows: [{
          source_payload: {
            engagement_cache: {
              fetched_at: new Date().toISOString(),
              items: [],
              records_schema_version: ENGAGEMENT_RECORDS_SCHEMA_VERSION,
              records: [
                {
                  id: 'it-2',
                  request_id: 'IT-SR-2',
                  subject: 'VPN',
                  status: 'closed',
                  form_status: 'Closed',
                  assigned_to: '—',
                  closed_by: null,
                  process_id: 'Live_IT_Service_Request_A00',
                  created_at: '2026-10-02T10:00:00Z',
                },
              ],
            },
          },
        }],
      };
    },
  };

  const itsm = await loadKissflowRecords(pool, {
    environment: 'production',
    applicationId: 'IT_Service_Management_A00',
    inventory: true,
  });
  assert.equal(itsm.items.length, 1);
  assert.equal(itsm.items[0].closed_by, 'Sakthivel');
  assert.equal(itsm.items[0].assigned_to, 'Sakthivel');
  assert.equal(sql.length, 1);
  assert.match(sql[0], /engagement_reporting\.application/);
  assert.doesNotMatch(sql.join('\n'), /snapshot_run|item i|Get-all-items/i);
});

test('Closed By condition prefers solver ActedBy then Closed_By and hides bots', () => {
  assert.equal(extractItsmCloserMeta({
    'IT Tech Support': [{ ActedBy: { Name: 'Sakthivel' }, Status: 'Completed' }],
    Closed_By: { Name: 'ITSM BOT' },
  }).closed_by, 'Sakthivel');
  assert.equal(extractItsmCloserMeta({
    Closed_By: { Name: 'Bhukkay Naik' },
    _status: 'Completed',
  }).closed_by, 'Bhukkay Naik');
  assert.equal(extractItsmCloserMeta({
    Closed_By: { Name: 'ITSM BOT' },
    _modified_by: { Name: 'ITSM BOT' },
    _status: 'Completed',
  }).closed_by, '');
});

test('open L1 ticket shows the L1 manager, not the report Assigned To', () => {
  const meta = assigneeMetaFromRaw({
    _status: 'InProgress',
    _current_step: 'InProgress',
    Column_A855mbiBz_: 'L1 Approval',
    _current_assigned_to: { Name: 'Asik', _id: 'Us-asik' },
    Column_Vz3Y600Rds: { Name: 'Asik', _id: 'Us-asik' },
    Column_Nk0Z92gcGU: 'Dinesh Agarwal',
    'Column_G_uFO-sPxf': [{ Status: 'InProgress', AssignedTo: { Name: 'Asik' } }],
  }, { itsm: true });
  assert.equal(meta.assigned_name, 'Dinesh Agarwal');
  assert.equal(meta.assignee_id, '');

  const rows = applyItsmMisExtras([{
    id: 't1',
    status: 'open',
    assigned_to: 'Asik',
    assignee_id: 'Us-asik',
    assignee_email: 'asik@refex.co.in',
  }], new Map([['t1', { live_assigned_to: 'Dinesh Agarwal' }]]));
  assert.equal(rows[0].assigned_to, 'Dinesh Agarwal');
  assert.equal(rows[0].assignee_id, undefined);
  assert.equal(rows[0].assignee_email, undefined);
});

test('L1 in-progress step assignee is used when the manager name is empty', () => {
  const meta = assigneeMetaFromRaw({
    _current_step: 'L1 Approval',
    Column_Vz3Y600Rds: 'Asik',
    'Column_G_uFO-sPxf': [
      { Status: 'Completed', AssignedTo: { Name: 'Asik' } },
      { Status: 'InProgress', AssignedTo: { Name: 'Dinesh Agarwal' } },
    ],
  }, { itsm: true });
  assert.equal(meta.assigned_name, 'Dinesh Agarwal');
});

test('reopen and closed tickets keep the stored assignee', () => {
  const reopen = assigneeMetaFromRaw({
    _current_step: 'IT Tech Reopen',
    Column_Vz3Y600Rds: { Name: 'Asik', _id: 'Us-asik' },
    Column_Nk0Z92gcGU: 'Dinesh Agarwal',
  }, { itsm: true });
  assert.equal(reopen.assigned_name, 'Asik');
  assert.equal(reopen.assignee_id, 'Us-asik');

  const closed = applyItsmMisExtras([{
    id: 't2',
    status: 'closed',
    assigned_to: 'Sakthivel',
    assignee_id: 'Us-sak',
  }], new Map([['t2', { live_assigned_to: 'Dinesh Agarwal', closed_by: 'Sakthivel' }]]));
  assert.equal(closed[0].assigned_to, 'Sakthivel');
  assert.equal(closed[0].assignee_id, 'Us-sak');
});

test('matching live assignee keeps the stored user id', () => {
  const meta = assigneeMetaFromRaw({
    _current_step: 'IT Tech Support',
    Column_Vz3Y600Rds: { Name: 'Kishore Yepuri', _id: 'Us-k' },
    'Column_M6Lo8-DcO7': [{ Status: 'InProgress', AssignedTo: { Name: 'Kishore Yepuri' } }],
  }, { itsm: true });
  assert.equal(meta.assigned_name, 'Kishore Yepuri');
  assert.equal(meta.assignee_id, 'Us-k');
});
