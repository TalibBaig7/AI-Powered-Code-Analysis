/**
 * Shared test helpers. Nothing here talks to the real Gemini API or Upstash:
 * both are replaced by local HTTP servers, so tests never use real quota.
 */
const http = require('node:http');
const { createApp } = require('../src/app');
const { createAiService } = require('../src/services/ai.service');
const { createRateLimiter } = require('../src/middleware/rateLimit');

const BASE_ENV = {
  GOOGLE_GEMINI_KEY: 'test-key-not-real',
  GEMINI_MODEL: 'test-model',
  AI_TIMEOUT_MS: '5000',
  MAX_CODE_CHARS: '100',
  RATE_LIMIT_PER_MINUTE: '1000',
  RATE_LIMIT_PER_DAY: '1000',
  GLOBAL_DAILY_LIMIT: '1000',
};

const MANAGED_KEYS = [
  ...Object.keys(BASE_ENV),
  'VERCEL', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL', 'NODE_ENV',
  'ALLOWED_ORIGINS', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN',
  'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'RATE_LIMIT_ALLOW_MEMORY_FALLBACK', 'PORT',
];

/** Resets the environment to a known baseline, then applies overrides. */
function setEnv(overrides = {}) {
  for (const key of MANAGED_KEYS) delete process.env[key];
  Object.assign(process.env, BASE_ENV, overrides);
}

/** An AI service stub: yields the given chunks, or throws `error` on start. */
function fakeAi({ chunks = ['Looks ', 'good.'], error, midStreamError } = {}) {
  const calls = [];
  return {
    calls,
    async streamReview(code, options) {
      calls.push({ code, options });
      if (error) throw error;
      return (async function* gen() {
        for (const c of chunks) yield c;
        if (midStreamError) throw midStreamError;
      })();
    },
  };
}

function buildApp({ ai = fakeAi(), now } = {}) {
  return createApp({ ai, rateLimiter: createRateLimiter(now ? { now } : {}) });
}

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

function close(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

/** Formats one Gemini streamGenerateContent SSE line. */
function geminiChunk(text) {
  const payload = { candidates: [{ content: { role: 'model', parts: [{ text }] }, index: 0 }] };
  return `data: ${JSON.stringify(payload)}\r\n\r\n`;
}

/**
 * A local stand-in for the Gemini REST API. Set `handler(req, res, body)` per test.
 * Records requests and whether the upstream connection was closed early (cancelled).
 */
async function startFakeGemini() {
  const state = { requests: [], closedEarly: 0, handler: null };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      state.requests.push({ url: req.url, headers: req.headers, body });
      res.on('close', () => { if (!res.writableFinished) state.closedEarly += 1; });
      state.handler(req, res, body);
    });
  });
  state.url = await listen(server);
  state.close = () => close(server);
  state.waitForClose = async (timeoutMs = 2000) => {
    const start = Date.now();
    while (state.closedEarly === 0 && Date.now() - start < timeoutMs) {
      await new Promise((r) => setTimeout(r, 10));
    }
    return state.closedEarly > 0;
  };
  return state;
}

/** Sends a JSON error the way the Gemini API does. */
function geminiError(res, status, message, details) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { code: status, message, status: 'ERROR', ...(details ? { details } : {}) } }));
}

function geminiApp(gemini, opts = {}) {
  return buildApp({ ai: createAiService({ baseUrl: gemini.url }), ...opts });
}

/** A local stand-in for the Upstash Redis REST pipeline endpoint. */
async function startFakeRedis() {
  const state = { counters: new Map(), requests: [], mode: 'ok' };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      state.requests.push({ url: req.url, auth: req.headers.authorization, commands: JSON.parse(raw) });
      if (state.mode === 'error') { res.writeHead(500); return res.end('boom'); }
      if (state.mode === 'garbage') { res.writeHead(200); return res.end('{"nope":true}'); }
      if (state.mode === 'hang') return undefined; // never responds -> client timeout
      const results = JSON.parse(raw).map(([cmd, key]) => {
        if (cmd === 'INCR') {
          state.counters.set(key, (state.counters.get(key) || 0) + 1);
          return { result: state.counters.get(key) };
        }
        return { result: 1 };
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(results));
    });
  });
  state.url = await listen(server);
  state.close = () => close(server);
  return state;
}

/** Parses an SSE body into [{ event, data }]. */
function parseSse(text) {
  return text
    .split('\n\n')
    .filter((block) => block.trim())
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block);
      const data = /^data: (.*)$/m.exec(block);
      return { event: event && event[1], data: data && JSON.parse(data[1]) };
    });
}

module.exports = {
  setEnv, fakeAi, buildApp, geminiApp, listen, close,
  startFakeGemini, geminiChunk, geminiError, startFakeRedis, parseSse,
};
