'use strict';

const assert = require('assert');
const { fetchKissflow } = require('../services/backend-api/src/lib/kissflowClient');

async function run() {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    if (calls < 3) {
      return {
        status: 429,
        ok: false,
        headers: { get: () => '0' },
        text: async () => 'rate limited',
      };
    }
    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
      text: async () => '{"ok":true}',
    };
  };

  try {
    const res = await fetchKissflow('https://example.test/kissflow', { method: 'GET' }, 4);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(calls, 3);
  } finally {
    global.fetch = originalFetch;
  }

  console.log('kissflow-retry.test.js passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
