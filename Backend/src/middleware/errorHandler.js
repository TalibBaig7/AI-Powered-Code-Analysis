const { HttpError } = require('../utils/httpError');
const { mapAiError } = require('../services/aiErrors');
const { logError } = require('../utils/logger');

function toHttpError(err) {
  if (err instanceof HttpError) return err;

  // body-parser errors
  if (err && err.type === 'entity.too.large') {
    return new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.');
  }
  if (err && err.type === 'entity.parse.failed') {
    return new HttpError(400, 'INVALID_JSON', 'The request body is not valid JSON.');
  }
  if (err && (err.type === 'encoding.unsupported' || err.type === 'charset.unsupported')) {
    return new HttpError(415, 'UNSUPPORTED_ENCODING', 'Unsupported request encoding.');
  }

  return mapAiError(err) || new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong while generating the review. Please try again.');
}

/**
 * Logs server-side failures only: 5xx responses and errors from upstream
 * services (Gemini). Client errors (bad JSON, compressed bodies, validation,
 * limits) are not logged: body-parser messages can quote the request body, and
 * the body is user code. Never logs request bodies, headers or credentials.
 */
function logIfUnexpected(req, err, httpError) {
  const isClientParseError = Boolean(err && err.type) && httpError.status < 500; // body-parser
  const isOwnClientError = err instanceof HttpError && httpError.status < 500;
  if (isClientParseError || isOwnClientError) return;
  const upstream = !(err instanceof HttpError) && mapAiError(err) ? err.status : undefined;
  logError('api', err, {
    route: `${req.method} ${req.baseUrl || ''}${req.path}`,
    status: httpError.status,
    code: httpError.code,
    upstream,
  });
}

// Express identifies error handlers by their 4-argument signature.
function errorHandler(err, req, res, next) {
  const httpError = toHttpError(err);
  logIfUnexpected(req, err, httpError);

  if (res.headersSent) return res.end();
  if (httpError.headers) res.set(httpError.headers);
  return res.status(httpError.status).json({ error: { code: httpError.code, message: httpError.message } });
}

function notFound(req, res, next) {
  next(new HttpError(404, 'NOT_FOUND', 'Endpoint not found.'));
}

module.exports = { errorHandler, notFound, toHttpError, logIfUnexpected };
