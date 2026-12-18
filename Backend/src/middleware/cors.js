const cors = require('cors');
const { getAllowedOrigins } = require('../config');
const { HttpError } = require('../utils/httpError');

/**
 * CORS restricted to approved origins.
 *
 * Browsers always send `Origin` on cross-origin requests (and on same-origin POSTs),
 * so a request from a non-approved site is rejected with 403 *before* it reaches the
 * AI service — not merely blocked from reading the response.
 * Requests with no Origin (curl, server-to-server) are allowed through; abuse from
 * those is handled by the rate limiter.
 */
const corsMiddleware = cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (getAllowedOrigins().has(origin.replace(/\/+$/, ''))) return callback(null, true);
    return callback(new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'This origin is not allowed to use the API.'));
  },
  methods: ['POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type'],
  exposedHeaders: ['Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset'],
  maxAge: 600,
});

module.exports = { corsMiddleware };
