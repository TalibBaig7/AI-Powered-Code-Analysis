const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { setEnv } = require('./helpers');
const { getConfig } = require('../src/config');
const { sanitize } = require('../src/utils/logger');

beforeEach(() => setEnv());

test('PORT falls back to 3000', () => {
  assert.equal(getConfig().port, 3000);
  process.env.PORT = '8080';
  assert.equal(getConfig().port, 8080);
  process.env.PORT = 'nonsense';
  assert.equal(getConfig().port, 3000);
});

test('memory rate limiting is allowed in development only (unless opted in)', () => {
  assert.equal(getConfig().allowMemoryRateLimit, true);
  process.env.VERCEL = '1';
  assert.equal(getConfig().allowMemoryRateLimit, false);
  process.env.RATE_LIMIT_ALLOW_MEMORY_FALLBACK = 'true';
  assert.equal(getConfig().allowMemoryRateLimit, true);
  delete process.env.VERCEL;
  delete process.env.RATE_LIMIT_ALLOW_MEMORY_FALLBACK;
  process.env.NODE_ENV = 'production';
  assert.equal(getConfig().allowMemoryRateLimit, false);
});

test('sanitize redacts keys, tokens and URL query strings, and caps length', () => {
  const key = `AIza${'A'.repeat(35)}`;
  const out = sanitize(`GET https://x.googleapis.com/v1/m?key=${key}&alt=sse Bearer abc.def x-goog-api-key: ${key}`);
  assert.doesNotMatch(out, /AIza|abc\.def|alt=sse/);
  assert.match(out, /https:\/\/x\.googleapis\.com\/v1\/m/);
  assert.ok(sanitize('y'.repeat(1000)).length <= 301);
});

test('Vercel entry exports the Express app with response streaming enabled', async () => {
  const mod = await import(path.join(__dirname, '../../api/ai/get-review.js'));
  assert.deepEqual(mod.config, { supportsResponseStreaming: true });
  assert.equal(typeof mod.default, 'function');
  assert.equal(typeof mod.default.listen, 'function', 'must be an Express app so Vercel skips its body helpers');
});

test('sanitize never throws on hostile values', () => {
  const hostile = { toString: 'x' };
  const circular = {};
  circular.self = circular;
  assert.equal(typeof sanitize(hostile), 'string');
  assert.equal(sanitize(circular), '[unprintable]');
  assert.equal(sanitize(undefined), '');
});

test('Gemini error details with non-string fields do not crash error mapping', () => {
  const { GoogleGenerativeAIFetchError } = require('@google/generative-ai');
  const { mapAiError } = require('../src/services/aiErrors');
  const err = new GoogleGenerativeAIFetchError('quota', 429, 'Too Many Requests', [
    { '@type': { toString: 'RetryInfo' }, retryDelay: { toString: '5s' } },
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: { toString: 'PerDay' } }] },
  ]);
  const mapped = mapAiError(err);
  assert.equal(mapped.status, 429);
  assert.equal(mapped.code, 'AI_RATE_LIMITED');
});
