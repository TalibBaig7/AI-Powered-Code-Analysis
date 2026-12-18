const express = require('express');
const { createReviewController } = require('../controllers/ai.controller');
const { requireJson, validateReview } = require('../middleware/validateReview');
const { HttpError } = require('../utils/httpError');
const { JSON_BODY_LIMIT } = require('../config');

function createAiRouter({ ai, rateLimiter }) {
  const router = express.Router();

  router.post(
    '/get-review',
    rateLimiter.perIp, // every attempt counts against the caller's per-IP limits
    requireJson,
    // inflate: false rejects gzip/deflate/br request bodies (415) instead of
    // decompressing them: browsers never compress request bodies, and refusing
    // them removes decompression-bomb and compressed-trailing-data DoS vectors.
    express.json({ limit: JSON_BODY_LIMIT, strict: true, inflate: false }),
    validateReview,
    rateLimiter.globalDaily, // only requests that will reach Gemini use global capacity
    createReviewController(ai),
  );

  router.all('/get-review', (req, res, next) => {
    res.set('Allow', 'POST, OPTIONS');
    next(new HttpError(405, 'METHOD_NOT_ALLOWED', 'This endpoint only accepts POST requests.'));
  });

  return router;
}

module.exports = { createAiRouter };
