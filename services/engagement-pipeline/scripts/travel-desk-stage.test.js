'use strict';
const assert = require('assert');
const { classifyTravelDeskStage, stageConversionHtml } = require('./build-travel-usage-html.js');

assert.strictEqual(classifyTravelDeskStage('Manager Approval'), 'manager_approval');
assert.strictEqual(classifyTravelDeskStage('Travel Desk'), 'travel_desk');
assert.strictEqual(classifyTravelDeskStage('Booking'), 'booking');
assert.strictEqual(classifyTravelDeskStage('Air Booking'), 'booking');
assert.strictEqual(classifyTravelDeskStage('Finance Review'), 'other');
const html = stageConversionHtml({
  completed: 10,
  booking: 2,
  travel_desk: 3,
  manager_approval: 1,
  other: 4,
});
assert.ok(html.includes('Stage conversion'));
assert.ok(html.includes('>10<'));
assert.ok(html.includes('Manager Approval'));
console.log('travel-desk-stage.test.js ok');
