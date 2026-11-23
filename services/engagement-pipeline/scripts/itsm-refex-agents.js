#!/usr/bin/env node
'use strict';

/**
 * IT Agents Refex roster for the Tech Helpdesk user table.
 * Prints JSON: [{ id, name, email, last_sign_in }]
 * last_sign_in is Asia/Kolkata YYYY-MM-DD HH:mm, or "".
 */
const https = require('https');

const ROLE_ID = 'RoDiFnpbtj4u';
const host = (process.env.KISSFLOW_HOST || 'refexgroup.kissflow.com').replace(/^https?:\/\//, '');
const accountId = process.env.KISSFLOW_ACCOUNT_ID || '';
const keyId = process.env.KISSFLOW_KEY || process.env.KISSFLOW_KEY_ID || '';
const keySecret = process.env.KISSFLOW_SECRET || '';

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: host,
        path,
        method: 'GET',
        headers: {
          'X-Access-Key-Id': keyId,
          'X-Access-Key-Secret': keySecret,
          Accept: 'application/json',
        },
        timeout: 20000,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new Error(`Kissflow HTTP ${res.statusCode}`));
            return;
          }
          try { resolve(JSON.parse(body)); } catch (err) { reject(err); }
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.end();
  });
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;
  return payload?.Data || payload?.data || [];
}

function istStamp(value) {
  const raw = value && typeof value === 'object' ? (value.v || value.dv || value.Date || '') : value;
  const when = new Date(raw || '');
  if (Number.isNaN(when.getTime())) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(when).replace('T', ' ');
}

async function main() {
  if (!accountId || !keyId || !keySecret) {
    process.stdout.write('[]');
    return;
  }
  const agents = [];
  for (let page = 1; page <= 20; page += 1) {
    const payload = await getJson(`/user/2/${encodeURIComponent(accountId)}?page_number=${page}&page_size=200`);
    const rows = rowsOf(payload);
    if (!rows.length) break;
    for (const row of rows) {
      const groups = Array.isArray(row.Groups) ? row.Groups : [];
      if (!groups.some((group) => group && group._id === ROLE_ID)) continue;
      agents.push(row);
    }
    if (rows.length < 200) break;
  }
  const detailed = [];
  for (const agent of agents) {
    let lastSignIn = '';
    try {
      const detail = await getJson(`/user/2/${encodeURIComponent(accountId)}/${encodeURIComponent(agent._id)}`);
      lastSignIn = istStamp(detail.LastLoggedInAt || detail._last_access);
    } catch {
      lastSignIn = '';
    }
    detailed.push({
      id: agent._id || '',
      name: String(agent.Name || '').trim(),
      email: String(agent.Email || '').trim().toLowerCase(),
      last_sign_in: lastSignIn,
    });
  }
  process.stdout.write(JSON.stringify(detailed));
}

main().catch(() => {
  process.stdout.write('[]');
});
