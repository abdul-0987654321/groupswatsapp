'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { resolvePingUrl, startSelfPing } = require('../src/self-ping');

test('resolvePingUrl picks RENDER_EXTERNAL_URL / PUBLIC_URL / SELF_PING_URL and appends /health', () => {
  assert.strictEqual(resolvePingUrl({}), null);
  assert.strictEqual(resolvePingUrl({ RENDER_EXTERNAL_URL: 'https://bot.onrender.com/' }), 'https://bot.onrender.com/health');
  assert.strictEqual(resolvePingUrl({ PUBLIC_URL: 'https://mybot.example.com' }), 'https://mybot.example.com/health');
  assert.strictEqual(resolvePingUrl({ SELF_PING_URL: 'https://custom.example.com/health' }), 'https://custom.example.com/health');
  assert.strictEqual(resolvePingUrl({ RENDER_EXTERNAL_URL: 'https://bot.onrender.com', SELF_PING_ENABLED: 'false' }), null);
});

test('startSelfPing calls fetch on the resolved /health endpoint and handles errors safely', async () => {
  assert.strictEqual(startSelfPing({ url: null }), null);

  const seen = [];
  const handle = startSelfPing({
    url: 'https://bot.onrender.com/health',
    intervalMs: 60000,
    fetchImpl: async (u) => {
      seen.push(u);
      return { ok: true, status: 200 };
    },
  });
  try {
    assert.strictEqual(await handle.pingOnce(), true);
    assert.deepStrictEqual(seen, ['https://bot.onrender.com/health']);
  } finally {
    handle.stop();
  }

  const failing = startSelfPing({
    url: 'https://bot.onrender.com/health',
    intervalMs: 60000,
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  try {
    assert.strictEqual(await failing.pingOnce(), false);
  } finally {
    failing.stop();
  }
});
