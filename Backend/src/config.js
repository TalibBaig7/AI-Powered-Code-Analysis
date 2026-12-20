/**
 * Central runtime configuration. Values are read from the environment on each
 * call so tests (and dev servers after a restart) always see current values.
 */

const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

const DEFAULT_MODEL = 'gemini-2.5-flash-lite';

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function list(value) {
  return (value || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function isProduction() {
  return Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production';
}

function getAllowedOrigins() {
  const origins = new Set(list(process.env.ALLOWED_ORIGINS));

  // Vercel system env vars: the deployment, branch and production URLs.
  for (const host of [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    if (host) origins.add(`https://${host}`);
  }

  if (!isProduction()) DEV_ORIGINS.forEach((o) => origins.add(o));

  return origins;
}

function getConfig() {
  const production = isProduction();
  return {
    production,
    port: toInt(process.env.PORT, 3000),
    gemini: {
      apiKey: process.env.GOOGLE_GEMINI_KEY || '',
      model: (process.env.GEMINI_MODEL || '').trim() || DEFAULT_MODEL,
      // Whole-request budget, including the time spent streaming the answer.
      // Keep it below the Vercel function maxDuration (60s in vercel.json).
      timeoutMs: toInt(process.env.AI_TIMEOUT_MS, 45000),
      // Caps the length (and cost) of each answer (findings + report).
      maxOutputTokens: toInt(process.env.GEMINI_MAX_OUTPUT_TOKENS, 8192),
    },
    maxCodeChars: toInt(process.env.MAX_CODE_CHARS, 20000),
    limits: {
      perIpPerMinute: toInt(process.env.RATE_LIMIT_PER_MINUTE, 5),
      perIpPerDay: toInt(process.env.RATE_LIMIT_PER_DAY, 100),
      globalPerDay: toInt(process.env.GLOBAL_DAILY_LIMIT, 500),
    },
    redis: {
      // Upstash Redis REST (free tier). Vercel's Upstash integration exposes KV_* names.
      url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '',
      token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '',
    },
    // In production the in-memory limiter is not trusted (it is per-instance on
    // serverless), so a Redis outage fails closed with 503 unless explicitly allowed.
    allowMemoryRateLimit: !production || process.env.RATE_LIMIT_ALLOW_MEMORY_FALLBACK === 'true',
  };
}

// Hard cap on raw JSON body size. Generous enough for MAX_CODE_CHARS of
// multi-byte / escaped characters; the character limit is enforced separately.
const JSON_BODY_LIMIT = '256kb';

module.exports = { getConfig, getAllowedOrigins, isProduction, JSON_BODY_LIMIT, DEFAULT_MODEL };
