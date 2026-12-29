#!/usr/bin/env node
'use strict';

/**
 * Read the operational total from a rendered scheduled-report HTML file.
 * Exit 0 with JSON. Exit 2 when the total cannot be read (do not treat as zero).
 */
const fs = require('fs');

const LABELS = [
  'All Tickets',
  'Total Leads',
  'Total Requests',
  'Total Claims',
  'Total Projects',
  'Total Tasks',
  'Total Sub-tasks',
  'Total',
];

function labeledNumber(html, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `>(\\d+)<\\/div>\\s*<div[^>]*>\\s*${escaped}\\s*<\\/div>`,
    'i',
  );
  const match = String(html || '').match(re);
  if (!match) return null;
  return Number(match[1]);
}

function readScheduledReportTotal(html) {
  const found = {};
  for (const label of LABELS) {
    const value = labeledNumber(html, label);
    if (value != null && Number.isFinite(value)) found[label] = value;
  }
  const keys = Object.keys(found);
  if (!keys.length) {
    return { ok: false, total: null, labels: found };
  }
  if (found['Total Projects'] != null || found['Total Tasks'] != null || found['Total Sub-tasks'] != null) {
    const total = (found['Total Projects'] || 0) + (found['Total Tasks'] || 0) + (found['Total Sub-tasks'] || 0);
    return { ok: true, total, labels: found };
  }
  const primary = ['All Tickets', 'Total Leads', 'Total Requests', 'Total Claims', 'Total']
    .map((label) => found[label])
    .find((value) => value != null);
  return { ok: primary != null, total: primary == null ? null : primary, labels: found };
}

function main() {
  const file = String(process.argv[2] || process.env.REPORT_FILE || '').trim();
  if (!file) {
    process.stderr.write('Report HTML path is required\n');
    process.exit(2);
  }
  if (!fs.existsSync(file)) {
    process.stderr.write(`Report HTML not found: ${file}\n`);
    process.exit(2);
  }
  const result = readScheduledReportTotal(fs.readFileSync(file, 'utf8'));
  if (!result.ok) {
    process.stderr.write('Rendered report total could not be read\n');
    process.exit(2);
  }
  process.stdout.write(JSON.stringify(result));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`${err.message || err}\n`);
    process.exit(2);
  }
}

module.exports = {
  labeledNumber,
  readScheduledReportTotal,
};
