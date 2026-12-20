const crypto = require('node:crypto');
const { getConfig } = require('../config');
const { HttpError } = require('../utils/httpError');
const { logWarn } = require('../utils/logger');

/**
 * Fixed-window request limits that protect the Gemini quota:
 *   - per client IP per minute   (RATE_LIMIT_PER_MINUTE)
 *   - per client IP per UTC day  (RATE_LIMIT_PER_DAY)
 *   - global per UTC day         (GLOBAL_DAILY_LIMIT), counted only for requests
 *     that passed validation and will actually call Gemini.
 *
 * Store:
 *   - Upstash Redis REST (free tier) when configured: shared by all serverless
 *     instances, atomic (MULTI/EXEC). Uses plain fetch, so no extra dependency.
 *   - In-memory: local development only. Increments are synchronous, so they
 *     are atomic within one Node process. In production a missing or unreachable
 *     Redis fails closed with 503, unless RATE_LIMIT_ALLOW_MEMORY_FALLBACK=true.
 */

const MINUTE = 60;
const DAY = 86400;

function createMemoryStore() {
  const counters = new Map(); // key -> { count, expiresAt }
  return {
    name: 'memory',
    async increment(entries) {
      const now = Date.now();
      if (counters.size > 10000) {
        for (const [k, v] of counters) if (v.expiresAt <= now) counters.delete(k);
      }
      return entries.map(({ key, ttl }) => {
        const entry = counters.get(key);
        if (!entry || entry.expiresAt <= now) {
          counters.set(key, { count: 1, expiresAt: now + ttl * 1000 });
          return 1;
        }
        entry.count += 1;
        return entry.count;
      });
    },
  };
}

/**
 * Upstash REST store. Commands run in a MULTI/EXEC transaction (`/multi-exec`), so
 * each INCR and its EXPIRE are applied atomically. INCR itself is atomic in Redis,
 * so concurrent requests from any number of instances each get a distinct count:
 * there is no read-then-write race that could let extra requests through.
 */
function createRedisStore({ url, token, timeoutMs = 2000 }) {
  const endpoint = `${url.replace(/\/+$/, '')}/multi-exec`;
  return {
    name: 'redis',
    async increment(entries) {
      const commands = entries.flatMap(({ key, ttl }) => [
        ['INCR', key],
        ['EXPIRE', key, String(ttl)],
      ]);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(commands),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Redis responded with HTTP ${res.status}`);
        const results = await res.json();
        if (!Array.isArray(results)) throw new Error('Unexpected Redis response');
        return entries.map((_, i) => {
          const item = results[i * 2];
          const count = Number(item && item.result);
          if (!Number.isFinite(count)) throw new Error('Unexpected Redis response');
          return count;
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Client IP. On Vercel, `x-real-ip` / `x-forwarded-for` are set by the platform and
 * can't be spoofed by the client. Elsewhere we use the socket address and ignore
 * forwarding headers, which a client could forge.
 */
function clientIp(req) {
  if (process.env.VERCEL) {
    const real = req.headers['x-real-ip'];
    if (real) return String(real).trim();
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return String(fwd).split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// IPs are hashed before being used as keys so raw addresses aren't stored in Redis.
const ipId = (ip) => crypto.createHash('sha256').update(ip).digest('hex').slice(0, 24);

const utcDay = (now) => new Date(now).toISOString().slice(0, 10);
const secondsUntil = (ms) => Math.max(1, Math.ceil(ms / 1000));
const nextUtcMidnight = (now) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};

const limiterUnavailable = () =>
  new HttpError(503, 'RATE_LIMITER_UNAVAILABLE', 'The service is temporarily unavailable. Please try again shortly.', {
    headers: { 'Retry-After': '30' },
  });

function createRateLimiter({ memoryStore = createMemoryStore(), now: clock = Date.now } = {}) {
  let warned = false;

  async function increment(entries) {
    const config = getConfig();
    const { url, token } = config.redis;

    if (url && token) {
      try {
        return await createRedisStore({ url, token }).increment(entries);
      } catch (err) {
        if (!config.allowMemoryRateLimit) {
          logWarn('rate-limit', `Redis unavailable, rejecting request (fail closed): ${err.message}`);
          throw limiterUnavailable();
        }
        if (!warned) {
          logWarn('rate-limit', `Redis unavailable, using in-memory store: ${err.message}`);
          warned = true;
        }
      }
    } else if (!config.allowMemoryRateLimit) {
      logWarn('rate-limit', 'No Redis configured in production; rejecting request. Set UPSTASH_REDIS_REST_URL/TOKEN.');
      throw limiterUnavailable();
    }

    return memoryStore.increment(entries);
  }

  /** Per-IP minute + day limits. Runs before the body is parsed. */
  async function perIp(req, res, next) {
    try {
      const { perIpPerMinute, perIpPerDay } = getConfig().limits;
      const now = clock();
      const id = ipId(clientIp(req));
      const minuteWindow = Math.floor(now / (MINUTE * 1000));
      const day = utcDay(now);

      const [minuteCount, dayCount] = await increment([
        { key: `rl:ip:m:${id}:${minuteWindow}`, ttl: MINUTE * 2 },
        { key: `rl:ip:d:${id}:${day}`, ttl: DAY + 3600 },
      ]);

      const minuteReset = secondsUntil((minuteWindow + 1) * MINUTE * 1000 - now);
      res.setHeader('RateLimit-Limit', String(perIpPerMinute));
      res.setHeader('RateLimit-Remaining', String(Math.max(0, perIpPerMinute - minuteCount)));
      res.setHeader('RateLimit-Reset', String(minuteReset));

      if (minuteCount > perIpPerMinute) {
        return next(
          new HttpError(429, 'RATE_LIMITED', `Too many review requests. Please wait ${minuteReset} seconds and try again.`, {
            headers: { 'Retry-After': String(minuteReset) },
          }),
        );
      }
      if (dayCount > perIpPerDay) {
        const dayReset = secondsUntil(nextUtcMidnight(now) - now);
        return next(
          new HttpError(429, 'DAILY_LIMIT_REACHED', `You've reached the daily limit of ${perIpPerDay} reviews. Please try again tomorrow.`, {
            headers: { 'Retry-After': String(dayReset) },
          }),
        );
      }
      return next();
    } catch (err) {
      return next(err);
    }
  }

  /** Global daily cap. Runs after validation, right before calling Gemini. */
  async function globalDaily(req, res, next) {
    try {
      const { globalPerDay } = getConfig().limits;
      const now = clock();
      const [count] = await increment([{ key: `rl:global:d:${utcDay(now)}`, ttl: DAY + 3600 }]);
      if (count > globalPerDay) {
        return next(
          new HttpError(503, 'DAILY_CAPACITY_REACHED', 'The service has reached its daily review capacity. Please try again tomorrow.', {
            headers: { 'Retry-After': String(secondsUntil(nextUtcMidnight(now) - now)) },
          }),
        );
      }
      return next();
    } catch (err) {
      return next(err);
    }
  }

  return { perIp, globalDaily };
}

module.exports = { createRateLimiter, createMemoryStore, createRedisStore, clientIp };
