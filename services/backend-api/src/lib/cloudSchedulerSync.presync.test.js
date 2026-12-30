'use strict';

const assert = require('assert');
const { shiftCronHoursBack, presyncJobNameFor } = require('./cloudSchedulerSync');

assert.strictEqual(shiftCronHoursBack('0 9 * * 1-5', 2), '0 7 * * 1-5');
assert.strictEqual(shiftCronHoursBack('30 18 * * *', 2), '30 16 * * *');
assert.strictEqual(shiftCronHoursBack('0 1 * * *', 2), '0 23 * * *');
assert.strictEqual(shiftCronHoursBack('15 9,18 * * *', 2), '15 7,16 * * *');
assert.strictEqual(shiftCronHoursBack('0 9,17 * * 1-5', 2), '0 7,15 * * 1-5');
assert.ok(presyncJobNameFor('55555555-5555-4555-8555-555555555555').startsWith('ne-presync-'));

console.log('cloudSchedulerSync.presync.test.js OK');
