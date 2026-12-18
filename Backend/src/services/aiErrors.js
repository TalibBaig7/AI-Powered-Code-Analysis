const {
  GoogleGenerativeAIFetchError,
  GoogleGenerativeAIResponseError,
  GoogleGenerativeAIAbortError,
  GoogleGenerativeAIError,
} = require('@google/generative-ai');
const { HttpError } = require('../utils/httpError');

// Upstream JSON is untrusted: only read string fields (String() on an object
// with a non-function "toString" property would throw).
const str = (v) => (typeof v === 'string' ? v : '');

/** Seconds from a Gemini RetryInfo detail ("30s", "12.5s"), if present. */
function retryAfterSeconds(details) {
  if (!Array.isArray(details)) return undefined;
  const info = details.find((d) => str(d && d['@type']).endsWith('RetryInfo'));
  const secs = Number.parseFloat(str(info && info.retryDelay));
  return Number.isFinite(secs) && secs > 0 ? Math.ceil(secs) : undefined;
}

function isDailyQuota(details) {
  if (!Array.isArray(details)) return false;
  return details.some(
    (d) =>
      str(d && d['@type']).endsWith('QuotaFailure') &&
      Array.isArray(d.violations) &&
      d.violations.some((v) => /PerDay/i.test(str(v && v.quotaId))),
  );
}

const timeoutError = () =>
  new HttpError(504, 'AI_TIMEOUT', 'The AI review took too long and was stopped. Try again, or review a smaller piece of code.');

/**
 * Maps any error raised while talking to Gemini to a client-safe HttpError.
 * Upstream messages are never forwarded: they can contain quota/project details.
 */
function mapAiError(err) {
  if (err instanceof HttpError) return err;

  if (err instanceof GoogleGenerativeAIAbortError || (err && err.name === 'AbortError')) {
    return timeoutError();
  }

  if (err instanceof GoogleGenerativeAIFetchError) {
    const status = Number(err.status);
    const retry = retryAfterSeconds(err.errorDetails);
    const headers = retry ? { 'Retry-After': String(retry) } : undefined;

    if (status === 429) {
      if (isDailyQuota(err.errorDetails)) {
        return new HttpError(503, 'AI_QUOTA_EXHAUSTED', "The AI service's daily quota has been used up. Please try again tomorrow.", { headers });
      }
      return new HttpError(
        429,
        'AI_RATE_LIMITED',
        `The AI service is receiving too many requests right now. Please try again in ${retry || 60} seconds.`,
        { headers: headers || { 'Retry-After': '60' } },
      );
    }
    if (status === 401 || status === 403 || (status === 400 && /api[ _]?key/i.test(err.message || ''))) {
      return new HttpError(503, 'AI_AUTH_FAILED', 'The AI service is not configured correctly. Please try again later.');
    }
    if (status === 404) {
      return new HttpError(503, 'AI_MODEL_UNAVAILABLE', 'The configured AI model is unavailable. Please try again later.');
    }
    if (status === 504) return timeoutError();
    if (status >= 500) {
      return new HttpError(503, 'AI_UNAVAILABLE', 'The AI service is temporarily unavailable. Please try again shortly.', { headers });
    }
    return new HttpError(502, 'AI_BAD_REQUEST', 'The AI service could not process this request.');
  }

  if (err instanceof GoogleGenerativeAIResponseError) {
    return new HttpError(422, 'AI_RESPONSE_BLOCKED', "The AI service declined to respond to this code (blocked by its safety filters).");
  }

  if (err instanceof GoogleGenerativeAIError) {
    // No HTTP status: either the connection failed or the stream broke mid-way.
    if (/Error fetching from/.test(err.message || '')) {
      return new HttpError(502, 'AI_NETWORK_ERROR', 'Could not reach the AI service. Please try again shortly.');
    }
    return new HttpError(502, 'AI_STREAM_ERROR', 'The connection to the AI service was interrupted. Please try again.');
  }

  return null;
}

module.exports = { mapAiError, timeoutError, retryAfterSeconds };
