'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { countScheduledReportTotal, websiteMatches } = require('../services/engagement-pipeline/scripts/count-scheduled-report-total');

test('website matcher requires a filter and a lead website', () => {
  assert.equal(websiteMatches('Modepro', 'Modepro'), true);
  assert.equal(websiteMatches('Modepro site', 'Modepro'), true);
  assert.equal(websiteMatches('', 'Modepro'), false);
  assert.equal(websiteMatches('Modepro', ''), false);
});

test('Lead total counts only the schedule website', () => {
  process.env.APPLICATION_ID = 'Lead_Trcaker_A00';
  process.env.WEBSITE_FILTER = 'Modepro';
  process.env.ENTITY_FILTER = '';
  const result = countScheduledReportTotal([
    { website: 'Modepro', instance_id: '1' },
    { website: 'Adonis', instance_id: '2' },
    { website_name: 'Modepro India', instance_id: '3' },
  ]);
  assert.equal(result.total, 2);
});

test('empty scoped list is total 0', () => {
  process.env.APPLICATION_ID = 'EMS_001_A00';
  process.env.ENTITY_FILTER = 'RIL_RMC';
  process.env.WEBSITE_FILTER = '';
  const result = countScheduledReportTotal([
    { entity: 'Refex', entity_key: 'REFEX', instance_id: '1' },
  ]);
  assert.equal(result.total, 0);
});
