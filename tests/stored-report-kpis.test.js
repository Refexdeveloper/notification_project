'use strict';

const assert = require('assert');
const { countStoredTodayKpis } = require('../services/engagement-pipeline/scripts/count-stored-today-kpis');
const { countStoredItsmSla } = require('../services/engagement-pipeline/scripts/count-stored-itsm-sla-kpis');
const { countStoredPmPortfolio } = require('../services/engagement-pipeline/scripts/count-stored-pm-portfolio-kpis');
const { evaluateStoredReportReady } = require('../services/engagement-pipeline/scripts/check-stored-report-ready');
const { buildStoredPendingDetail } = require('../services/engagement-pipeline/scripts/build-stored-pending-detail');
const { countStoredDeadlineSla } = require('../services/engagement-pipeline/scripts/count-stored-deadline-sla');
const { buildStoredTravelSections } = require('../services/engagement-pipeline/scripts/build-stored-travel-sections');
const {
  snapshotProcessStatus,
  assigneePeople,
  stampPayload,
  groupItemsByProcess,
} = require('../services/backend-api/src/lib/persistLiveSnapshot');

process.env.APPLICATION_ID = 'IT_Service_Management_A00';
process.env.PROCESS_ID = 'Live_IT_Service_Request_A00';
process.env.ENTITY_FILTER = 'Refex';

const today = new Date().toISOString();
const kpis = countStoredTodayKpis([
  {
    kf_process_id: 'Live_IT_Service_Request_A00',
    status: 'open',
    entity: 'Refex',
    created_at: today,
    source: 'Email',
    assigned_to: 'Sakthivel',
    assignee_id: 'UsAgent1',
  },
  {
    kf_process_id: 'Live_IT_Service_Request_A00',
    status: 'closed',
    entity: 'Refex',
    created_at: '2026-01-01T00:00:00.000Z',
    closed_at: today,
    modified_at: today,
    source: 'Mobile',
    closed_by: 'Sakthivel',
  },
  {
    kf_process_id: 'Live_IT_Service_Request_Extrovis_A00',
    status: 'open',
    entity: 'Extrovis',
    created_at: today,
  },
]);
assert.strictEqual(kpis.total_tickets, 2);
assert.strictEqual(kpis.open_tickets, 1);
assert.strictEqual(kpis.closed_tickets, 1);
assert.strictEqual(kpis.opened_today, 1);
assert.strictEqual(kpis.closed_today, 1);
assert.strictEqual(kpis.source_all.Email, 1);
assert.strictEqual(kpis.source_all.Mobile, 1);

process.env.PROCESS_ID = 'Live_IT_Service_Request_Extrovis_A00';
process.env.ENTITY_FILTER = '';
const sapKpis = countStoredTodayKpis([
  {
    kf_process_id: 'Live_IT_Service_Request_Extrovis_A00',
    status: 'open',
    sap: true,
    assignee_email: 'kishore.yepuri@extrovis.com',
    assigned_to: 'Kishore Yepuri',
    created_at: today,
  },
  {
    kf_process_id: 'Live_IT_Service_Request_Extrovis_A00',
    status: 'closed',
    sap: 'Yes',
    closed_by: 'Sumeet Dongre',
    created_at: '2026-01-01T00:00:00.000Z',
    closed_at: today,
  },
]);
assert.strictEqual(sapKpis.sap_tickets, 2);
assert.strictEqual(sapKpis.sap_open, 1);
assert.strictEqual(sapKpis.sap_closed, 1);
process.env.PROCESS_ID = 'Live_IT_Service_Request_A00';
process.env.ENTITY_FILTER = 'Refex';

const sla = countStoredItsmSla([
  {
    kf_process_id: 'Live_IT_Service_Request_A00',
    status: 'open',
    current_step: 'IT Tech Support',
    ticket_type: 'Service Request',
    created_at: '2026-12-01T00:00:00.000Z',
    modified_at: '2026-12-01T00:00:00.000Z',
    sla_minutes: 60,
    closure_minutes: 60,
    form_status: 'InProgress',
    entity: 'Refex',
    assignee_id: 'UsAgent1',
  },
  {
    kf_process_id: 'Live_IT_Service_Request_A00',
    status: 'closed',
    ticket_type: 'Incident',
    sla_breached: 'SLA Breached',
    created_at: today,
    entity: 'Refex',
  },
], { now: Date.parse('2026-12-29T12:00:00.000Z') });
assert.strictEqual(sla.sla_breached_open, 1);
assert.strictEqual(sla.sla_breached_closed, 1);

process.env.APPLICATION_ID = 'Project_Management_Tracker_A00';
process.env.PROCESS_ID = 'Project_Sub_Task_A01';
process.env.ENTITY_FILTER = '';
const portfolio = countStoredPmPortfolio([
  {
    kf_process_id: 'Project_Sub_Task_A01',
    process_id: 'Project_Sub_Task_A01',
    status: 'open',
    project_id: 'PRJ-1',
    entity: 'Refex',
    expected_at: '2026-12-01T00:00:00.000Z',
  },
  {
    kf_process_id: 'Sub_Task_Process_A00',
    process_id: 'Sub_Task_Process_A00',
    status: 'closed',
    entity: 'Refex',
    expected_at: '2026-12-20T00:00:00.000Z',
    closed_at: '2026-12-20T00:00:00.000Z',
  },
]);
assert.strictEqual(portfolio.total_tasks, 1);
assert.strictEqual(portfolio.pending_tasks, 1);
assert.strictEqual(portfolio.total_projects, 1);
assert.strictEqual(portfolio.total_subtasks, 1);
assert.strictEqual(portfolio.sla_breached_tasks, 1);

assert.strictEqual(snapshotProcessStatus({ _status: 'Completed' }), 'Completed');
assert.strictEqual(snapshotProcessStatus({ _status: 'Withdrawn' }), 'Withdrawn');
assert.strictEqual(snapshotProcessStatus({ _status: 'InProgress' }), 'InProgress');
assert.deepStrictEqual(
  assigneePeople({ _current_assigned_to: [{ _id: 'Us1', Name: 'Asha', Kind: 'User' }] }).map((row) => row.id),
  ['Us1'],
);
assert.strictEqual(stampPayload({ _id: 'Pk1' }, { closed_at: today, modified_at: today })._completed_at, today);
assert.strictEqual(groupItemsByProcess([{ _id: 'Pk1', _process_id: 'Live_IT_Service_Request_A00' }]).size, 1);

const ready = evaluateStoredReportReady({
  records: [{ status: 'closed', created_at: today, closed_at: today, modified_at: today }],
  records_schema_version: 14,
  fetched_at: today,
});
assert.strictEqual(ready.ready, true);
const stale = evaluateStoredReportReady({
  records: [{ status: 'open', created_at: today, modified_at: today }],
  records_schema_version: 14,
  fetched_at: '2020-01-01T00:00:00.000Z',
});
assert.strictEqual(stale.ready, false);
assert.strictEqual(stale.reason, 'cache_stale');
const missingModified = evaluateStoredReportReady({
  records: Array.from({ length: 12 }, (_, i) => ({
    status: 'open',
    created_at: today,
    instance_id: `Pk${i}`,
  })),
  records_schema_version: 14,
  fetched_at: today,
});
assert.strictEqual(missingModified.ready, false);
assert.strictEqual(missingModified.reason, 'modified_at_missing');

process.env.APPLICATION_ID = 'IT_Service_Management_A00';
const pending = buildStoredPendingDetail([
  {
    kf_process_id: 'Live_IT_Service_Request_A00',
    status: 'open',
    entity: 'Refex',
    requested_by: 'Ravi',
    assigned_to: 'Sakthivel',
    current_step: 'IT Tech Support',
    created_at: '2026-12-20T00:00:00.000Z',
  },
  {
    kf_process_id: 'Live_IT_Service_Request_A00',
    status: 'closed',
    entity: 'Refex',
    created_at: today,
  },
], { applicationId: 'IT_Service_Management_A00', processId: 'Live_IT_Service_Request_A00', entityFilter: 'Refex' });
assert.strictEqual(pending.length, 1);
assert.strictEqual(pending[0].pending_with, 'Sakthivel');

const solarSla = countStoredDeadlineSla([
  { kf_process_id: 'Technician_Reimbursement__YTLM', status: 'open', expected_at: '2026-12-01T00:00:00.000Z', entity: 'Refex' },
  { kf_process_id: 'Technician_Reimbursement__YTLM', status: 'open', expected_at: '2027-01-01T00:00:00.000Z', entity: 'Refex' },
], { processId: 'Technician_Reimbursement__YTLM', entityFilter: '', now: Date.parse('2026-12-29T12:00:00.000Z') });
assert.strictEqual(solarSla.sla_breached, 1);

const travel = buildStoredTravelSections([
  {
    kf_process_id: 'Travel_Management_A02',
    status: 'open',
    entity: 'Venwind',
    company: 'Venwind',
    requested_by: 'Meera',
    assigned_to: 'Desk',
    current_step: 'Travel Desk',
    request_id: 'TR-1',
    created_at: '2026-12-20T00:00:00.000Z',
    expected_at: '2026-12-21T00:00:00.000Z',
  },
], 'Venwind');
assert.strictEqual(travel.pending.length, 1);
assert.strictEqual(travel.sla_breached_open, 1);

console.log('stored-report-kpis.test.js passed');
