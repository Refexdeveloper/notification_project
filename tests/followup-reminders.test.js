'use strict';

const assert = require('assert');
const {
  extractEmail,
  parseFollowupAt,
  classifyFollowups,
  mapFollowupRow,
  expandLeadFollowups,
  resolveRecipientEmail,
  isRgmlLead,
  suggestFieldMap,
  normalizeFollowupConfig,
  buildUpcomingMail,
  buildDigestMail,
  pickMockFollowupItems,
  digestDue,
} = require('../services/backend-api/src/lib/followupReminders');

const config = {
  datetime_field: 'Latest_Followup_Date',
  recipient_field: 'Final_Sales_Person_user',
  title_field: 'Name',
  status_field: 'Lead_Status',
  reminder_minutes: 30,
  skip_closed: true,
  timezone: 'Asia/Kolkata',
  digest_hour: 8,
  digest_minute: 0,
};

assert.strictEqual(extractEmail('Sales <asha@refex.co.in>'), 'asha@refex.co.in');
assert.strictEqual(extractEmail({ Name: 'Asha', Email: 'asha@refex.co.in' }), 'asha@refex.co.in');

const parsed = parseFollowupAt('2026-12-21T16:15:00+05:30 Asia/Kolkata');
assert.ok(parsed instanceof Date);
assert.strictEqual(parsed.toISOString(), '2026-12-21T10:45:00.000Z');

const sampleLead = {
  _id: 'PkEkeWxk7CJZ',
  Name: 'LEAD-Refex Mobility-0003 - testing',
  Untitled_Field: 'testing',
  RGML_Lead_Stages: 'Identified',
  Lead_Number: 'LEAD-Refex Mobility-0003',
  Website_and_form: 'Refex Mobility',
  Lead_Status: 'Open',
  Deadline: '2026-12-22T10:43:28Z',
  Latest_Followup_Date: '2026-12-23T16:00:00+05:30 Asia/Kolkata',
  Notification_date: '2026-12-22',
  Final: 'raghul.je@refex.co.in',
  Final_Sales_Person_user: {
    _id: 'UsCyVwuplHVM',
    Name: 'Raghul J E',
    Kind: 'User',
  },
  'Table::Follow_Up_Details': [
    {
      _id: 'Follow_Up_Details_FqAUeOpZU1',
      Follow_Up_Date: '2026-12-21',
      Follow_Up_Description: "to visit the client and discuss the lead's pricing",
      Follow_Up_Status: 'Planned',
      Follow_Up_Date_Time: '2026-12-21T16:15:00+05:30 Asia/Kolkata',
    },
    {
      _id: 'Follow_Up_Details_MAb0W3z_nJ',
      Follow_Up_Date: '2026-12-23',
      Follow_Up_Description: 'testing',
      Follow_Up_Status: 'Planned',
      Follow_Up_Date_Time: '2026-12-23T16:00:00+05:30 Asia/Kolkata',
    },
  ],
};

assert.strictEqual(isRgmlLead(sampleLead), true);
assert.strictEqual(isRgmlLead({ Website_and_form: 'RMC' }), false);
assert.strictEqual(isRgmlLead({ Website_and_form: { v: 'Refex Mobility' } }), true);
assert.strictEqual(resolveRecipientEmail(sampleLead, config), 'raghul.je@refex.co.in');
assert.strictEqual(
  resolveRecipientEmail(
    { Final_Sales_Person_user: { _id: 'UsCyVwuplHVM', Name: 'Raghul J E' } },
    config,
    new Map([['UsCyVwuplHVM', 'raghul.je@refex.co.in']]),
  ),
  'raghul.je@refex.co.in',
);

const expanded = expandLeadFollowups({
  instance_id: sampleLead._id,
  process_id: 'Lead_tracker_1_A00',
  source_payload: sampleLead,
}, config);
assert.strictEqual(expanded.length, 2);
assert.strictEqual(expanded[0].recipient_email, 'raghul.je@refex.co.in');
assert.strictEqual(expanded[0].customer, 'testing');
assert.strictEqual(expanded[0].lead_stage, 'Identified');
assert.strictEqual(expanded[0].followup_at, '2026-12-21T10:45:00.000Z');
assert.strictEqual(expanded[1].followup_at, '2026-12-23T10:30:00.000Z');

const now = new Date('2026-12-21T10:00:00.000Z'); // 15:30 IST, 45 min before 16:15
const upcomingSoon = classifyFollowups(expanded, config, new Date('2026-12-21T10:00:00.000Z'));
assert.strictEqual(upcomingSoon.upcoming.length, 0);

const inWindow = classifyFollowups(expanded, config, new Date('2026-12-21T10:20:00.000Z')); // 15:50 IST
assert.strictEqual(inWindow.upcoming.length, 1);
assert.strictEqual(inWindow.today.length, 1);
assert.match(inWindow.upcoming[0].title, /LEAD-Refex Mobility-0003/);

const afterSlot = classifyFollowups(expanded, config, new Date('2026-12-21T11:10:00.000Z')); // 16:40 IST
assert.strictEqual(afterSlot.upcoming.length, 0);
assert.strictEqual(afterSlot.today.length, 0);
assert.strictEqual(afterSlot.skipped.length, 1);
assert.strictEqual(afterSlot.skipped[0].reason, 'past');
assert.strictEqual(afterSlot.skipped[0].followup_at, '2026-12-21T10:45:00.000Z');

const upcomingMail = buildUpcomingMail(inWindow.upcoming, config);
assert.match(upcomingMail.subject, /Follow-up in 30 minutes/);
assert.match(upcomingMail.text, /next 30 minutes/);
assert.match(upcomingMail.html, /Customer/);
assert.match(upcomingMail.html, /testing/);
assert.match(upcomingMail.html, /Lead Stage/);
assert.match(upcomingMail.html, /Identified/);
assert.match(upcomingMail.text, /Identified/);
assert.match(upcomingMail.html, /refexOne/);
assert.match(upcomingMail.html, /Upcoming reminder/);
assert.match(upcomingMail.html, /font-family:Arial, Helvetica, sans-serif/);
assert.match(upcomingMail.html, /padding:12px 12px;border-bottom:1px solid #e8eef5;background:#ffffff;font-family:Arial, Helvetica, sans-serif;/);
assert.match(upcomingMail.text, /testing/);

const digestMail = buildDigestMail(inWindow.today, config, now);
assert.match(digestMail.subject, /Today's follow-ups \(1\)/);
assert.match(digestMail.html, /Customer/);
assert.match(digestMail.html, /testing/);
assert.match(digestMail.html, /Identified/);
assert.match(digestMail.html, /Morning digest/);

const mockToday = pickMockFollowupItems({ today: inWindow.today, mapped: expanded, config }, new Date('2026-12-21T10:20:00.000Z'));
assert.strictEqual(mockToday.source, 'today');
assert.strictEqual(mockToday.items.length, 1);

const mockUpcoming = pickMockFollowupItems({ today: [], mapped: expanded, config }, new Date('2026-12-21T11:10:00.000Z'));
assert.strictEqual(mockUpcoming.source, 'upcoming');
assert.match(mockUpcoming.items[0].title, /LEAD-Refex Mobility-0003/);

const mockSample = pickMockFollowupItems({ today: [], mapped: [], config }, new Date('2026-12-21T11:10:00.000Z'));
assert.strictEqual(mockSample.source, 'sample');
assert.strictEqual(mockSample.used_sample, true);

assert.strictEqual(digestDue(config, new Date('2026-12-21T02:40:00.000Z')), true); // 08:10 IST
assert.strictEqual(digestDue(config, new Date('2026-12-21T01:00:00.000Z')), false); // 06:30 IST

const fallback = mapFollowupRow({
  instance_id: 'lead-fallback',
  source_payload: {
    Name: 'Fallback lead',
    Lead_Status: 'Open',
    Latest_Followup_Date: '2026-12-21T16:00:00+05:30 Asia/Kolkata',
    Final_Sales_Person_user: { Email: 'asha@refex.co.in' },
  },
}, config);
assert.strictEqual(fallback.followup_at, '2026-12-21T10:30:00.000Z');

const deadlineOnly = mapFollowupRow({
  instance_id: 'PkEk_zv6Ae8Y',
  source_payload: {
    Name: 'LEAD-Refex Mobility-1265 - Amal Raj',
    Lead_Number: 'LEAD-Refex Mobility-1265',
    Lead_Status: 'Open',
    Deadline: '2026-12-22T05:58:54Z',
    Notification_date: '2026-12-22',
    Final_Sales_Person_user: { Email: 'shraddha.pandey@refex.co.in' },
  },
}, { ...config, datetime_field: 'Deadline' });
assert.strictEqual(deadlineOnly.followup_at, null);

const suggested = suggestFieldMap(
  [{ name: 'Deadline' }, { name: 'Notification_date' }, { name: 'Latest_Followup_Date' }],
  'Lead_Trcaker_A00',
);
assert.strictEqual(suggested.datetime_field, 'Latest_Followup_Date');
assert.strictEqual(suggested.recipient_field, 'Final_Sales_Person_user');
assert.strictEqual(suggested.status_field, 'Lead_Status');

const normalized = normalizeFollowupConfig({
  application_id: 'Lead_Trcaker_A00',
  datetime_field: 'Deadline',
  recipient_field: '_current_assigned_to',
  status_field: '_status',
});
assert.strictEqual(normalized.datetime_field, 'Latest_Followup_Date');
assert.strictEqual(normalized.recipient_field, 'Final_Sales_Person_user');
assert.strictEqual(normalized.status_field, 'Lead_Status');

const reminderSource = require('fs').readFileSync(
  require('path').join(__dirname, '../services/backend-api/src/lib/followupReminders.js'),
  'utf8',
);
assert.match(reminderSource, /const rgmlMirror = mirror\.rows\.filter/);
assert.match(reminderSource, /source: 'mirror'/);
assert.match(reminderSource, /if \(directory\.size < 20\)/);
assert.match(reminderSource, /discoveryReady/);

console.log('followup-reminders.test.js passed');
