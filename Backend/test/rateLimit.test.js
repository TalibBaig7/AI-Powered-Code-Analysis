const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { setEnv, buildApp, fakeAi, startFakeRedis } = require('./helpers');

// A fixed clock 30s into a minute, so a window boundary can't split a test.
const NOW = Date.UTC(2026, 5, 15, 12, 0, 30);
const now = () => NOW;

let redis;
beforeEach(async () => {
  setEnv();
  redis = await startFakeRedis();
});
afterEach(() => redis.close());

const send = (app, { ip, body = { code: 'a' } } = {}) => {
  const req = request(app).post('/api/ai/get-review');
  if (ip) req.set('x-real-ip', ip);
  return req.send(body);
};

const redisEnv = (extra = {}) => ({
  UPSTASH_REDIS_REST_URL: redis.url,
  UPSTASH_REDIS_REST_TOKEN: 'test-token',
  ...extra,
});

test('per-minute limit returns 429 with Retry-After and RateLimit headers', async () => {
  setEnv({ RATE_LIMIT_PER_MINUTE: '2' });
  const app = buildApp({ now });
  const first = await send(app);
  assert.equal(first.status, 200);
  assert.equal(first.headers['ratelimit-limit'], '2');
  assert.equal(first.headers['ratelimit-remaining'], '1');
  assert.equal((await send(app)).status, 200);

  const blocked = await send(app);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');
  assert.equal(blocked.headers['retry-after'], '30');
  assert.equal(blocked.headers['ratelimit-remaining'], '0');
});

test('per-minute window resets in the next minute', async () => {
  setEnv({ RATE_LIMIT_PER_MINUTE: '1' });
  let t = NOW;
  const app = buildApp({ now: () => t });
  assert.equal((await send(app)).status, 200);
  assert.equal((await send(app)).status, 429);
  t += 60000;
  assert.equal((await send(app)).status, 200);
});

test('per-IP daily limit returns 429 DAILY_LIMIT_REACHED', async () => {
  setEnv({ RATE_LIMIT_PER_DAY: '2' });
  let t = NOW;
  const app = buildApp({ now: () => t });
  assert.equal((await send(app)).status, 200);
  t += 60000;
  assert.equal((await send(app)).status, 200);
  t += 60000;
  const res = await send(app);
  assert.equal(res.status, 429);
  assert.equal(res.body.error.code, 'DAILY_LIMIT_REACHED');
  assert.equal(Number(res.headers['retry-after']), (Date.UTC(2026, 5, 16) - t) / 1000);
});

test('global daily cap returns 503 DAILY_CAPACITY_REACHED and stops calling the AI', async () => {
  setEnv({ GLOBAL_DAILY_LIMIT: '2', VERCEL: '1', ...redisEnv() });
  const ai = fakeAi();
  const app = buildApp({ ai, now });
  assert.equal((await send(app, { ip: '1.1.1.1' })).status, 200);
  assert.equal((await send(app, { ip: '2.2.2.2' })).status, 200);
  const res = await send(app, { ip: '3.3.3.3' });
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'DAILY_CAPACITY_REACHED');
  assert.ok(Number(res.headers['retry-after']) > 0);
  assert.equal(ai.calls.length, 2);
});

test('invalid requests count per IP but not against global capacity', async () => {
  setEnv({ GLOBAL_DAILY_LIMIT: '1' });
  const app = buildApp({ now });
  assert.equal((await send(app, { body: { code: '' } })).status, 400);
  assert.equal((await send(app, { body: {} })).status, 400);
  assert.equal((await send(app)).status, 200); // global slot still available
  assert.equal((await send(app)).status, 503);
});

test('Redis store: limits are shared and keyed by a hashed IP', async () => {
  setEnv({ RATE_LIMIT_PER_MINUTE: '2', VERCEL: '1', ...redisEnv() });
  // Two separate app instances = two serverless instances sharing one Redis.
  const a = buildApp({ now });
  const b = buildApp({ now });
  assert.equal((await send(a, { ip: '9.9.9.9' })).status, 200);
  assert.equal((await send(b, { ip: '9.9.9.9' })).status, 200);
  assert.equal((await send(a, { ip: '9.9.9.9' })).status, 429);
  assert.equal((await send(b, { ip: '8.8.8.8' })).status, 200);

  assert.equal(redis.requests[0].url, '/multi-exec');
  assert.equal(redis.requests[0].auth, 'Bearer test-token');
  const keys = [...redis.counters.keys()].join(' ');
  assert.ok(!keys.includes('9.9.9.9'), 'raw IP must not be stored');
});

test('KV_REST_API_* (Vercel Upstash integration) env names are supported', async () => {
  setEnv({ VERCEL: '1', KV_REST_API_URL: redis.url, KV_REST_API_TOKEN: 't' });
  assert.equal((await send(buildApp({ now }), { ip: '1.1.1.1' })).status, 200);
  assert.ok(redis.requests.length > 0);
});

for (const mode of ['error', 'garbage', 'hang', 'down']) {
  test(`production: Redis ${mode} fails closed with 503 and never calls the AI`, async () => {
    setEnv({ VERCEL: '1', ...redisEnv() });
    if (mode === 'down') process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:1';
    else redis.mode = mode;
    const ai = fakeAi();
    const res = await send(buildApp({ ai, now }), { ip: '1.1.1.1' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'RATE_LIMITER_UNAVAILABLE');
    assert.equal(res.headers['retry-after'], '30');
    assert.equal(ai.calls.length, 0);
  });
}

test('production without Redis configured fails closed with 503', async () => {
  setEnv({ VERCEL: '1' });
  const res = await send(buildApp({ now }), { ip: '1.1.1.1' });
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'RATE_LIMITER_UNAVAILABLE');
});

test('production with RATE_LIMIT_ALLOW_MEMORY_FALLBACK=true uses memory when Redis fails', async () => {
  setEnv({ VERCEL: '1', RATE_LIMIT_ALLOW_MEMORY_FALLBACK: 'true', RATE_LIMIT_PER_MINUTE: '1', ...redisEnv() });
  redis.mode = 'error';
  const app = buildApp({ now });
  assert.equal((await send(app, { ip: '1.1.1.1' })).status, 200);
  assert.equal((await send(app, { ip: '1.1.1.1' })).status, 429); // memory limit still enforced
});

test('development: Redis failure falls back to the in-memory limiter', async () => {
  setEnv({ RATE_LIMIT_PER_MINUTE: '1', ...redisEnv() });
  redis.mode = 'error';
  const app = buildApp({ now });
  assert.equal((await send(app)).status, 200);
  assert.equal((await send(app)).status, 429);
});

test('outside Vercel, X-Forwarded-For / X-Real-IP cannot be used to dodge the limit', async () => {
  setEnv({ RATE_LIMIT_PER_MINUTE: '1' });
  const app = buildApp({ now });
  assert.equal((await send(app, { ip: '1.1.1.1' })).status, 200);
  const res = await request(app).post('/api/ai/get-review')
    .set('x-real-ip', '2.2.2.2').set('x-forwarded-for', '3.3.3.3').send({ code: 'a' });
  assert.equal(res.status, 429);
});

for (const store of ['memory', 'redis']) {
  test(`${store}: concurrent requests never exceed the per-minute limit`, async () => {
    setEnv({ RATE_LIMIT_PER_MINUTE: '5', ...(store === 'redis' ? { VERCEL: '1', ...redisEnv() } : {}) });
    const app = buildApp({ now });
    const results = await Promise.all(Array.from({ length: 25 }, () => send(app, { ip: '7.7.7.7' })));
    const statuses = results.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 200).length, 5);
    assert.equal(statuses.filter((s) => s === 429).length, 20);
  });

  test(`${store}: concurrent requests never exceed the global daily cap`, async () => {
    setEnv({ GLOBAL_DAILY_LIMIT: '3', ...(store === 'redis' ? { VERCEL: '1', ...redisEnv() } : {}) });
    const ai = fakeAi();
    const app = buildApp({ ai, now });
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => send(app, { ip: `10.0.0.${i}` })));
    assert.equal(results.filter((r) => r.status === 200).length, 3);
    assert.equal(ai.calls.length, 3);
  });
}

test('Redis increments are sent as one MULTI/EXEC transaction', async () => {
  setEnv({ VERCEL: '1', ...redisEnv() });
  await send(buildApp({ now }), { ip: '1.1.1.1' });
  const first = redis.requests[0];
  assert.equal(first.url, '/multi-exec');
  assert.deepEqual(first.commands.map((c) => c[0]), ['INCR', 'EXPIRE', 'INCR', 'EXPIRE']);
});
