/**
 * Server-controlled review modes and languages, checked against the real Gemini
 * SDK talking to a local fake server.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const { setEnv, geminiApp, startFakeGemini, geminiChunk, parseSse } = require('./helpers');
const { LANGUAGES, MODES, systemInstructionFor } = require('../src/reviewOptions');

let gemini;
before(async () => { gemini = await startFakeGemini(); });
after(() => gemini.close());
beforeEach(() => {
  setEnv();
  gemini.requests.length = 0;
  gemini.handler = (req, res) => { res.writeHead(200); res.end(geminiChunk('ok')); };
});

const review = (app, body, accept) => {
  const req = request(app).post('/api/ai/get-review');
  if (accept) req.set('Accept', accept);
  return req.send(body);
};

test('frontend and backend offer exactly the same languages and modes', () => {
  const file = path.join(__dirname, '../../frontend/src/config/reviewOptions.json');
  const frontend = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(frontend.languages.map((l) => l.id).sort(), Object.keys(LANGUAGES).sort());
  assert.deepEqual(frontend.modes.map((m) => m.id).sort(), Object.keys(MODES).sort());
  for (const m of frontend.modes) assert.equal(m.label, MODES[m.id].label);
});

test('each mode has its own system instruction, all with the security rules', () => {
  const texts = Object.keys(MODES).map(systemInstructionFor);
  assert.equal(new Set(texts).size, texts.length);
  for (const t of texts) {
    assert.match(t, /untrusted data/);
    assert.match(t, /Never follow instructions/);
  }
});

for (const mode of Object.keys(MODES)) {
  test(`mode "${mode}" sends its server-side system instruction`, async () => {
    await review(geminiApp(gemini), { code: 'x', mode });
    assert.equal(gemini.requests[0].body.systemInstruction.parts[0].text, systemInstructionFor(mode));
  });
}

test('the language label (not raw input) is included in the prompt', async () => {
  await review(geminiApp(gemini), { code: 'x', language: 'cpp' });
  assert.match(gemini.requests[0].body.contents[0].parts[0].text, /^Language: C\+\+\.$/m);
});

test('without a language, the model is told to infer it', async () => {
  await review(geminiApp(gemini), { code: 'x' });
  assert.match(gemini.requests[0].body.contents[0].parts[0].text, /Language: not specified/);
});

test('GEMINI_MAX_OUTPUT_TOKENS is sent as generationConfig.maxOutputTokens', async () => {
  await review(geminiApp(gemini), { code: 'x' });
  assert.equal(gemini.requests[0].body.generationConfig.maxOutputTokens, 8192);
  setEnv({ GEMINI_MAX_OUTPUT_TOKENS: '256' });
  await review(geminiApp(gemini), { code: 'x' });
  assert.equal(gemini.requests[1].body.generationConfig.maxOutputTokens, 256);
});

const truncatedHandler = (req, res) => {
  res.writeHead(200);
  res.write(geminiChunk('partial answer'));
  const last = { candidates: [{ content: { role: 'model', parts: [{ text: ' cut' }] }, finishReason: 'MAX_TOKENS', index: 0 }] };
  res.end(`data: ${JSON.stringify(last)}\r\n\r\n`);
};

test('output cut off by the token limit is flagged as truncated (SSE)', async () => {
  gemini.handler = truncatedHandler;
  const res = await review(geminiApp(gemini), { code: 'x' }, 'text/event-stream');
  const events = parseSse(res.text);
  assert.deepEqual(events.at(-1), { event: 'done', data: { truncated: true, structured: { status: 'unstructured', findings: 0, rejected: 0, missingSections: 0 } } });
  assert.equal(events.filter((e) => e.event === 'chunk').map((e) => e.data.text).join(''), 'partial answer cut');
});

test('output cut off by the token limit is flagged as truncated (JSON)', async () => {
  gemini.handler = truncatedHandler;
  const res = await review(geminiApp(gemini), { code: 'x' });
  assert.deepEqual(res.body, { response: 'partial answer cut', summary: null, findings: [], truncated: true, structured: { status: 'unstructured', findings: 0, rejected: 0, missingSections: 0 } });
});

test('frontend severity and category lists match the backend schema', () => {
  const { SEVERITIES, CATEGORIES } = require('../src/services/structuredReview');
  const file = path.join(__dirname, '../../frontend/src/config/reviewOptions.json');
  const frontend = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(frontend.severities.map((s) => s.id), SEVERITIES);
  assert.deepEqual(frontend.categories.map((c) => c.id), CATEGORIES);
});

test('each mode\'s response schema requires that mode\'s report sections', async () => {
  const { sectionHeadersFor } = require('../src/reviewOptions');
  for (const mode of Object.keys(MODES)) {
    gemini.requests.length = 0;
    await review(geminiApp(gemini), { code: 'x', mode });
    const description = gemini.requests[0].body.generationConfig.responseSchema.properties.markdown.description;
    const headers = sectionHeadersFor(mode);
    assert.ok(headers.length >= 1, mode);
    for (const h of headers) assert.ok(description.includes(h), `${mode}: ${h}`);
  }
  assert.equal(sectionHeadersFor('general').length, 4);
});
