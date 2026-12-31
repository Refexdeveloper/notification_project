'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { REQUIRED_REPORT_BCC, withRequiredReportBcc } = require('./requiredReportBcc');

test('adds the three required Bcc addresses and keeps existing ones', () => {
  assert.deepEqual(withRequiredReportBcc(['mohamedaasik.m@refex.co.in', 'Gowtham.S@refex.co.in']), [
    'mohamedaasik.m@refex.co.in',
    'gowtham.s@refex.co.in',
    'srivaths.varadharajan@refex.co.in',
    'pravinkumar.raja@refex.co.in',
  ]);
});

test('required Bcc list is exactly the three monitoring addresses', () => {
  assert.deepEqual(REQUIRED_REPORT_BCC, [
    'gowtham.s@refex.co.in',
    'srivaths.varadharajan@refex.co.in',
    'pravinkumar.raja@refex.co.in',
  ]);
});
