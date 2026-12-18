/**
 * Runs the real Gemini SDK against a local fake Gemini server to check how each
 * upstream failure is reported to the client.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { setEnv, geminiApp, startFakeGemini, geminiChunk, geminiError, buildApp, fakeAi } = require('./helpers');
const { createAiService } = require('../src/services/ai.service');

let gemini;
before(async () => { gemini = await startFakeGemini(); });
after(() => gemini.close());
beforeEach(() => {
  setEnv();
  gemini.requests.length = 0;
});

const review = (app) => request(app).post('/api/ai/get-review').send({ code: 'const a = 1;' });

/** Captures console.error output during fn. */
async function captureErrors(fn) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.join(' '));
  try { await fn(); } finally { console.error = original; }
  return lines.join('\n');
}

test('sends the configured model, API key header and a delimited prompt', async () => {
  setEnv({ GEMINI_MODEL: 'my-model' });
  gemini.handler = (req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(geminiChunk('ok')); };
  const res = await review(geminiApp(gemini));
  assert.equal(res.status, 200);
  assert.equal(res.body.response, 'ok');

  const { url, headers, body } = gemini.requests[0];
  assert.match(url, /^\/v1beta\/models\/my-model:streamGenerateContent\?alt=sse$/);
  assert.equal(headers['x-goog-api-key'], 'test-key-not-real');
  assert.match(body.systemInstruction.parts[0].text, /untrusted data/);
  const prompt = body.contents[0].parts[0].text;
  const id = /BEGIN_UNTRUSTED_CODE_([0-9a-f]{16})/.exec(prompt)[1];
  assert.ok(prompt.includes(`BEGIN_UNTRUSTED_CODE_${id}\n1 | const a = 1;\nEND_UNTRUSTED_CODE_${id}`));
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.generationConfig.responseSchema.type, 'object');
});

test('GEMINI_MODEL defaults to gemini-2.5-flash-lite', async () => {
  setEnv();
  delete process.env.GEMINI_MODEL;
  gemini.handler = (req, res) => { res.writeHead(200); res.end(geminiChunk('ok')); };
  await review(geminiApp(gemini));
  assert.match(gemini.requests[0].url, /models\/gemini-2\.5-flash-lite:/);
});

const quotaDetails = (quotaId, retryDelay) => [
  { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] },
  { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay },
];

const cases = [
  ['per-minute rate limit (429)', (res) => geminiError(res, 429, 'Resource exhausted', quotaDetails('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '17.2s')),
    429, 'AI_RATE_LIMITED', { 'retry-after': '18' }],
  ['daily quota exhausted (429 PerDay)', (res) => geminiError(res, 429, 'Quota exceeded', quotaDetails('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '3600s')),
    503, 'AI_QUOTA_EXHAUSTED', { 'retry-after': '3600' }],
  ['invalid API key (400)', (res) => geminiError(res, 400, 'API key not valid. Please pass a valid API key.'), 503, 'AI_AUTH_FAILED'],
  ['permission denied (403)', (res) => geminiError(res, 403, 'Permission denied'), 503, 'AI_AUTH_FAILED'],
  ['unknown model (404)', (res) => geminiError(res, 404, 'models/x is not found'), 503, 'AI_MODEL_UNAVAILABLE'],
  ['server error (500)', (res) => geminiError(res, 500, 'Internal'), 503, 'AI_UNAVAILABLE'],
  ['overloaded (503)', (res) => geminiError(res, 503, 'The model is overloaded'), 503, 'AI_UNAVAILABLE'],
  ['upstream deadline (504)', (res) => geminiError(res, 504, 'Deadline exceeded'), 504, 'AI_TIMEOUT'],
  ['other bad request (400)', (res) => geminiError(res, 400, 'Invalid argument'), 502, 'AI_BAD_REQUEST'],
  ['response blocked by safety filters', (res) => { res.writeHead(200); res.end(`data: ${JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } })}\r\n\r\n`); },
    422, 'AI_RESPONSE_BLOCKED'],
  ['malformed stream data', (res) => { res.writeHead(200); res.end('data: {not json\r\n\r\n'); }, 502, 'AI_STREAM_ERROR'],
];

for (const [name, handler, status, code, headers = {}] of cases) {
  test(`Gemini ${name} -> ${status} ${code}`, async () => {
    gemini.handler = (req, res) => handler(res);
    let res;
    await captureErrors(async () => { res = await review(geminiApp(gemini)); });
    assert.equal(res.status, status);
    assert.equal(res.body.error.code, code);
    for (const [h, v] of Object.entries(headers)) assert.equal(res.headers[h], v);
    // Upstream text must never reach the client.
    assert.doesNotMatch(JSON.stringify(res.body), /googleapis|quotaId|PerDay|FreeTier|Resource exhausted|Deadline|overloaded|API key not valid/i);
  });
}

test('network failure (Gemini unreachable) -> 502 AI_NETWORK_ERROR', async () => {
  let res;
  await captureErrors(async () => {
    res = await review(buildApp({ ai: createAiService({ baseUrl: 'http://127.0.0.1:1' }) }));
  });
  assert.equal(res.status, 502);
  assert.equal(res.body.error.code, 'AI_NETWORK_ERROR');
});

test('unexpected errors return a generic 500 without internal details', async () => {
  const ai = fakeAi({ error: new Error('db password=hunter2 at /srv/secret.js') });
  let res;
  const logs = await captureErrors(async () => { res = await review(buildApp({ ai })); });
  assert.equal(res.status, 500);
  assert.equal(res.body.error.code, 'INTERNAL_ERROR');
  assert.doesNotMatch(JSON.stringify(res.body), /hunter2|secret/);
  assert.match(logs, /INTERNAL_ERROR/);
});

test('server logs redact API keys and never include the submitted code', async () => {
  const leakyKey = `AIza${'x'.repeat(35)}`;
  gemini.handler = (req, res) => geminiError(res, 500, `failure for key=${leakyKey} token ${leakyKey}`);
  const logs = await captureErrors(async () => {
    await request(geminiApp(gemini)).post('/api/ai/get-review').send({ code: 'SECRET_USER_CODE_123' });
  });
  assert.match(logs, /AI_UNAVAILABLE/);
  assert.doesNotMatch(logs, /AIza/);
  assert.doesNotMatch(logs, /SECRET_USER_CODE_123/);
  assert.doesNotMatch(logs, /test-key-not-real/);
});
