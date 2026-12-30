'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isPgPool,
  loadApplicationEngagementCache,
  saveEngagementCache,
} = require('./engagementCache');

function cachePayload() {
  return {
    fetched_at: '2026-12-30T04:00:00.000Z',
    items: [{ id: '1' }],
    records: [{ request_id: 'HD-1' }],
    records_schema_version: 14,
  };
}

test('checked-out pg Client is not treated as a Pool', () => {
  const client = {
    query: async () => ({ rows: [] }),
    connect: async () => {
      throw new Error('Client has already been connected. You cannot reuse a client.');
    },
    release: () => undefined,
  };
  const pool = {
    query: async () => ({ rows: [] }),
    connect: async () => client,
  };
  assert.equal(isPgPool(client), false);
  assert.equal(isPgPool(pool), true);
});

test('loadApplicationEngagementCache queries a checked-out Client without reconnecting', async () => {
  const calls = [];
  const client = {
    connect: async () => {
      throw new Error('Client has already been connected. You cannot reuse a client.');
    },
    release: () => undefined,
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ source_payload: { engagement_cache: cachePayload() } }] };
    },
  };
  const cache = await loadApplicationEngagementCache(client, 'production', 'IT_Service_Management_A00');
  assert.equal(cache.records[0].request_id, 'HD-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params[1], 'IT_Service_Management_A00');
});

test('loadApplicationEngagementCache checks out a Pool client for large cache reads', async () => {
  const released = [];
  const client = {
    query: async (sql) => {
      if (String(sql).startsWith('SET statement_timeout')) return { rows: [] };
      return { rows: [{ source_payload: { engagement_cache: cachePayload() } }] };
    },
    release: () => released.push(true),
  };
  const pool = {
    connect: async () => client,
    query: async () => {
      throw new Error('pool.query should not run when connect is available');
    },
  };
  const cache = await loadApplicationEngagementCache(pool, 'production', 'EMS_001_A00');
  assert.equal(cache.items.length, 1);
  assert.equal(released.length, 1);
});

test('saveEngagementCache writes through a checked-out Client', async () => {
  const updates = [];
  const client = {
    connect: async () => {
      throw new Error('Client has already been connected. You cannot reuse a client.');
    },
    release: () => undefined,
    query: async (sql, params) => {
      if (String(sql).includes('SELECT source_payload')) {
        return { rows: [{ source_payload: { engagement_cache: cachePayload() } }] };
      }
      updates.push({ sql, params });
      return { rows: [] };
    },
  };
  const saved = await saveEngagementCache(client, {
    environment: 'production',
    applicationId: 'EMS_001_A00',
    payload: cachePayload(),
  });
  assert.equal(saved.records[0].request_id, 'HD-1');
  assert.equal(updates.length, 1);
});
