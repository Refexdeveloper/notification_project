'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  scheduleIdFromIdempotency,
  runBelongsToSchedule,
  failureReason,
  isRmcTravelSchedule,
} = require('./scheduleSendHistory');

const DESK = 'd0e1f2a3-b4c5-4d6e-9f2a-3b4c5d6e7f80';
const RMC = 'e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4';

test('reads schedule id from idempotency key', () => {
  assert.equal(
    scheduleIdFromIdempotency(`${DESK}-2026-12-07T10:45:28Z`),
    DESK,
  );
  assert.equal(scheduleIdFromIdempotency(null), null);
});

test('history matches the schedule that owns the idempotency key', () => {
  const run = { idempotency_key: `${DESK}-2026-12-07T04:29:23Z` };
  assert.equal(
    runBelongsToSchedule({
      run,
      deliveries: [{ recipient_email: 'desk@refex.co.in' }],
      scheduleId: DESK,
      scheduleEmails: ['desk@refex.co.in'],
      knownScheduleIds: [DESK, RMC],
    }),
    true,
  );
  assert.equal(
    runBelongsToSchedule({
      run,
      deliveries: [{ recipient_email: 'desk@refex.co.in' }],
      scheduleId: RMC,
      scheduleEmails: ['rmc@refex.co.in'],
      knownScheduleIds: [DESK, RMC],
    }),
    false,
  );
});

test('skipped empty report keeps the skip reason', () => {
  assert.equal(
    failureReason({ status: 'SKIPPED', error_message: 'Skipped: total count is 0' }, []),
    'Skipped: total count is 0',
  );
});

test('failed reason prefers stored error text', () => {
  assert.equal(
    failureReason({ status: 'FAILED', error_message: 'SMTP 550 mailbox unavailable' }, []),
    'SMTP 550 mailbox unavailable',
  );
  assert.match(
    failureReason({ status: 'FAILED', error_message: '' }, [
      { delivery_status: 'FAILED', recipient_email: 'a@refex.co.in' },
    ]),
    /SMTP delivery failed/,
  );
});

test('RMC Travel send-now guard only applies to that entity', () => {
  assert.equal(isRmcTravelSchedule('Expense_and_Travel_Management_A00', 'RIL_RMC'), true);
  assert.equal(isRmcTravelSchedule('Expense_and_Travel_Management_A00', 'Refex'), false);
  assert.equal(isRmcTravelSchedule('EMS_001_A00', 'RIL_RMC'), false);
});
