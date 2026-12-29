#!/usr/bin/env node
'use strict';

const { loadStoredEngagementCache } = require('./load-stored-engagement-cache');

function keyOf(row) {
  return String(row?.user_id || row?.email || row?.user_email || '').trim().toLowerCase();
}

function main() {
  const users = JSON.parse(process.env.USERS_JSON || '[]');
  if (!Array.isArray(users)) {
    process.stdout.write('[]');
    return;
  }
  const cache = loadStoredEngagementCache(process.env.APPLICATION_ID || '');
  const items = Array.isArray(cache?.items) ? cache.items : [];
  const byKey = new Map();
  for (const item of items) {
    const keys = [item.user_id, item.email, item.user_name].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
    for (const key of keys) {
      if (item.last_sign_in) byKey.set(key, item.last_sign_in);
    }
  }
  const merged = users.map((row) => {
    const hit = byKey.get(keyOf(row))
      || byKey.get(String(row.user_email || row.email || '').trim().toLowerCase())
      || byKey.get(String(row.user_name || '').trim().toLowerCase());
    if (!hit) return row;
    const current = row.last_sign_in ? new Date(row.last_sign_in).getTime() : 0;
    const next = new Date(hit).getTime();
    if (!Number.isFinite(next) || next < current) return row;
    const ist = new Date(next + 5.5 * 60 * 60 * 1000);
    const formatted = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')} ${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
    return { ...row, last_sign_in: formatted, ever_logged_in: true };
  });
  process.stdout.write(JSON.stringify(merged));
}

try {
  main();
} catch (err) {
  process.stderr.write(String(err.message || err));
  process.exit(1);
}
