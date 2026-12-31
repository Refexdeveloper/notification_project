'use strict';

/** Every scheduled report keeps these Bcc copies. Existing Bcc addresses stay. */
const REQUIRED_REPORT_BCC = [
  'gowtham.s@refex.co.in',
  'srivaths.varadharajan@refex.co.in',
  'pravinkumar.raja@refex.co.in',
];

function withRequiredReportBcc(recipientsBcc) {
  const seen = new Set();
  const out = [];
  for (const raw of [...(recipientsBcc || []), ...REQUIRED_REPORT_BCC]) {
    const email = String(raw || '')
      .trim()
      .toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

module.exports = {
  REQUIRED_REPORT_BCC,
  withRequiredReportBcc,
};
