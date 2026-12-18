const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { setEnv, buildApp, fakeAi } = require('./helpers');

beforeEach(() => setEnv());

const review = (app, origin) => {
  const req = request(app).post('/api/ai/get-review');
  if (origin) req.set('Origin', origin);
  return req.send({ code: 'a' });
};

test('allows the Vite dev origin in development', async () => {
  const res = await review(buildApp(), 'http://localhost:5173');
  assert.equal(res.status, 200);
  assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:5173');
});

test('rejects an unknown origin with 403 before calling the AI', async () => {
  const ai = fakeAi();
  const res = await review(buildApp({ ai }), 'https://evil.example');
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'ORIGIN_NOT_ALLOWED');
  assert.equal(res.headers['access-control-allow-origin'], undefined);
  assert.equal(ai.calls.length, 0);
});

test('allows requests without an Origin header (non-browser clients)', async () => {
  const res = await review(buildApp());
  assert.equal(res.status, 200);
});

test('in production, localhost is rejected and Vercel URLs are allowed', async () => {
  setEnv({ VERCEL: '1', VERCEL_URL: 'app-abc.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'app.vercel.app', RATE_LIMIT_ALLOW_MEMORY_FALLBACK: 'true' });
  assert.equal((await review(buildApp(), 'http://localhost:5173')).status, 403);
  assert.equal((await review(buildApp(), 'https://app-abc.vercel.app')).status, 200);
  assert.equal((await review(buildApp(), 'https://app.vercel.app')).status, 200);
});

test('ALLOWED_ORIGINS adds custom domains (trailing slash tolerated)', async () => {
  setEnv({ ALLOWED_ORIGINS: 'https://review.example.com/, https://other.example.com' });
  assert.equal((await review(buildApp(), 'https://review.example.com')).status, 200);
  assert.equal((await review(buildApp(), 'https://other.example.com')).status, 200);
});

test('preflight succeeds for an allowed origin', async () => {
  const res = await request(buildApp())
    .options('/api/ai/get-review')
    .set('Origin', 'http://localhost:5173')
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'content-type');
  assert.equal(res.status, 204);
  assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:5173');
});
