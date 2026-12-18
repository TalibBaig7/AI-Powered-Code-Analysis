/**
 * SSE streaming, cancellation and timeouts, exercised over a real HTTP
 * connection with the real Gemini SDK pointed at a local fake server.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  setEnv, geminiApp, startFakeGemini, geminiChunk, geminiError, parseSse, close, buildApp, fakeAi,
} = require('./helpers');

let gemini;
const unhandled = [];
const onUnhandled = (err) => unhandled.push(err);

before(async () => {
  gemini = await startFakeGemini();
  process.on('unhandledRejection', onUnhandled);
});
after(async () => {
  process.off('unhandledRejection', onUnhandled);
  await gemini.close();
});
beforeEach(() => {
  setEnv();
  gemini.requests.length = 0;
  gemini.closedEarly = 0;
});

const quiet = async (fn) => {
  const original = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = original; }
};

const sseRequest = (app, code = 'const a = 1;') =>
  request(app).post('/api/ai/get-review').set('Accept', 'text/event-stream').send({ code });

/** Streams `parts` with a small delay between each, then ends. */
const streamParts = (parts, { thenHang = false, thenDestroy = false } = {}) => (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  let i = 0;
  const next = () => {
    if (i < parts.length) {
      res.write(geminiChunk(parts[i++]));
      return setTimeout(next, 5);
    }
    if (thenDestroy) return res.socket.destroy();
    if (!thenHang) return res.end();
    return undefined;
  };
  next();
};

test('streams chunks as SSE events followed by done', async () => {
  gemini.handler = streamParts(['## Review', ' part 2', ' part 3']);
  const res = await sseRequest(geminiApp(gemini));
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^text\/event-stream/);
  assert.match(res.headers['cache-control'], /no-cache/);
  assert.equal(res.headers['x-accel-buffering'], 'no');

  const events = parseSse(res.text);
  assert.deepEqual(events, [
    { event: 'chunk', data: { text: '## Review' } },
    { event: 'chunk', data: { text: ' part 2' } },
    { event: 'chunk', data: { text: ' part 3' } },
    { event: 'done', data: { truncated: false, structured: { status: 'unstructured', findings: 0, rejected: 0, missingSections: 0 } } },
  ]);
});

test('chunks reach the client before the stream finishes (not buffered)', async () => {
  let release;
  gemini.handler = (req, res) => {
    res.writeHead(200);
    res.write(geminiChunk('first'));
    release = () => res.end(geminiChunk('second'));
  };
  const server = geminiApp(gemini).listen(0);
  const base = await new Promise((r) => server.on('listening', () => r(`http://127.0.0.1:${server.address().port}`)));
  try {
    const res = await fetch(`${base}/api/ai/get-review`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: '{"code":"a"}',
    });
    const reader = res.body.getReader();
    const { value } = await reader.read();
    assert.match(new TextDecoder().decode(value), /"text":"first"/);
    release();
    let rest = '';
    for (;;) { const r = await reader.read(); if (r.done) break; rest += new TextDecoder().decode(r.value); }
    assert.match(rest, /"text":"second"/);
    assert.match(rest, /event: done/);
  } finally {
    await close(server);
  }
});

test('errors before the stream starts are plain JSON with an HTTP status', async () => {
  gemini.handler = (req, res) => geminiError(res, 429, 'slow down');
  const res = await quiet(() => sseRequest(geminiApp(gemini)));
  assert.equal(res.status, 429);
  assert.match(res.headers['content-type'], /application\/json/);
  assert.equal(res.body.error.code, 'AI_RATE_LIMITED');
});

test('validation errors are JSON even when SSE is requested', async () => {
  const res = await sseRequest(geminiApp(gemini), '');
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'EMPTY_CODE');
});

test('connection dropped mid-stream -> partial chunks then an error event', async () => {
  gemini.handler = streamParts(['partial'], { thenDestroy: true });
  const res = await quiet(() => sseRequest(geminiApp(gemini)));
  assert.equal(res.status, 200);
  const events = parseSse(res.text);
  assert.deepEqual(events[0], { event: 'chunk', data: { text: 'partial' } });
  assert.equal(events.at(-1).event, 'error');
  assert.equal(events.at(-1).data.code, 'AI_STREAM_ERROR');
  assert.ok(!events.some((e) => e.event === 'done'));
});

test('safety block mid-stream -> error event AI_RESPONSE_BLOCKED', async () => {
  const ai = fakeAi({ chunks: ['ok so far'], midStreamError: Object.assign(new (require('@google/generative-ai').GoogleGenerativeAIResponseError)('blocked'), {}) });
  const res = await quiet(() => sseRequest(buildApp({ ai })));
  const events = parseSse(res.text);
  assert.equal(events.at(-1).event, 'error');
  assert.equal(events.at(-1).data.code, 'AI_RESPONSE_BLOCKED');
});

test('timeout before Gemini responds -> 504 AI_TIMEOUT and upstream request cancelled', async () => {
  setEnv({ AI_TIMEOUT_MS: '150' });
  gemini.handler = () => {}; // never responds
  const started = Date.now();
  const res = await quiet(() => request(geminiApp(gemini)).post('/api/ai/get-review').send({ code: 'a' }));
  assert.equal(res.status, 504);
  assert.equal(res.body.error.code, 'AI_TIMEOUT');
  assert.ok(Date.now() - started < 2000);
  assert.ok(await gemini.waitForClose(), 'upstream connection should be aborted');
});

test('timeout mid-stream -> chunks so far, then error event AI_TIMEOUT', async () => {
  setEnv({ AI_TIMEOUT_MS: '200' });
  gemini.handler = streamParts(['started'], { thenHang: true });
  const res = await quiet(() => sseRequest(geminiApp(gemini)));
  const events = parseSse(res.text);
  assert.deepEqual(events[0], { event: 'chunk', data: { text: 'started' } });
  assert.deepEqual(events.at(-1).data.code, 'AI_TIMEOUT');
  assert.ok(await gemini.waitForClose(), 'upstream connection should be aborted');
});

test('client cancellation aborts the upstream Gemini request', async () => {
  gemini.handler = streamParts(['first chunk'], { thenHang: true });
  const server = geminiApp(gemini).listen(0);
  const base = await new Promise((r) => server.on('listening', () => r(`http://127.0.0.1:${server.address().port}`)));
  const controller = new AbortController();
  try {
    const res = await fetch(`${base}/api/ai/get-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: '{"code":"a"}',
      signal: controller.signal,
    });
    const reader = res.body.getReader();
    await reader.read(); // first chunk arrived
    controller.abort();
    assert.ok(await gemini.waitForClose(), 'upstream connection should be aborted when the client leaves');
  } finally {
    await close(server);
  }
});

test('client cancellation before Gemini responds also aborts upstream', async () => {
  gemini.handler = () => {}; // hangs
  const server = geminiApp(gemini).listen(0);
  const base = await new Promise((r) => server.on('listening', () => r(`http://127.0.0.1:${server.address().port}`)));
  const controller = new AbortController();
  try {
    const pending = fetch(`${base}/api/ai/get-review`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"code":"a"}', signal: controller.signal,
    }).catch((e) => e);
    while (gemini.requests.length === 0) await new Promise((r) => setTimeout(r, 10));
    controller.abort();
    assert.equal((await pending).name, 'AbortError');
    assert.ok(await gemini.waitForClose());
  } finally {
    await close(server);
  }
});

test('aborted streams never cause unhandled promise rejections', async () => {
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(unhandled, []);
});

test('JSON mode (no Accept: text/event-stream) still returns { response }', async () => {
  gemini.handler = streamParts(['a', 'b', 'c']);
  const res = await request(geminiApp(gemini)).post('/api/ai/get-review').send({ code: 'x' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { response: 'abc', summary: null, findings: [], truncated: false, structured: { status: 'unstructured', findings: 0, rejected: 0, missingSections: 0 } });
});

test('timeouts, cancellations and stream failures leave no timers or connections behind', async () => {
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  const settle = () => new Promise((r) => setTimeout(r, 100));
  await settle();
  const baselineTimers = timers();

  const server = geminiApp(gemini).listen(0);
  const base = await new Promise((r) => server.on('listening', () => r(`http://127.0.0.1:${server.address().port}`)));
  const post = (signal) => fetch(`${base}/api/ai/get-review`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: '{"code":"a"}', signal,
  });

  try {
    await quiet(async () => {
      // 5 timeouts mid-stream
      setEnv({ AI_TIMEOUT_MS: '100' });
      gemini.handler = streamParts(['x'], { thenHang: true });
      for (let i = 0; i < 5; i++) await (await post()).text();

      // 5 client cancellations mid-stream
      setEnv();
      for (let i = 0; i < 5; i++) {
        const c = new AbortController();
        const res = await post(c.signal);
        await res.body.getReader().read();
        c.abort();
      }

      // 5 upstream failures mid-stream
      gemini.handler = streamParts(['x'], { thenDestroy: true });
      for (let i = 0; i < 5; i++) await (await post()).text();
    });

    const start = Date.now();
    while (gemini.closedEarly < 10 && Date.now() - start < 3000) await settle();
    assert.ok(gemini.closedEarly >= 10, `every timed-out/cancelled upstream request is closed (got ${gemini.closedEarly})`);
  } finally {
    await close(server);
  }

  await settle();
  assert.ok(timers() <= baselineTimers, `timers leaked: ${timers()} active vs ${baselineTimers} before`);
  assert.deepEqual(unhandled, []);
});
