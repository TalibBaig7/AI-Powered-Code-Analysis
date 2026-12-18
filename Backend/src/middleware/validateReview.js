const { getConfig } = require('../config');
const { HttpError } = require('../utils/httpError');
const { LANGUAGES, MODES, DEFAULT_MODE } = require('../reviewOptions');

/** Rejects anything that isn't a JSON request before the body is parsed. */
function requireJson(req, res, next) {
  if (!req.is('application/json')) {
    return next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', "Requests must use 'Content-Type: application/json'."));
  }
  return next();
}

/**
 * Validates `{ code: string, language?: string, mode?: string }`.
 * `language` and `mode` must be ids from the server's allow-lists; free-form
 * instructions are never accepted from the client. The validated values are
 * stored on `res.locals.review`.
 */
function validateReview(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(new HttpError(400, 'INVALID_BODY', "The request body must be a JSON object containing 'code'."));
  }

  const { code } = body;
  if (code === undefined) {
    return next(new HttpError(400, 'MISSING_CODE', "The request body must include 'code'."));
  }
  if (typeof code !== 'string') {
    return next(new HttpError(400, 'INVALID_CODE', "'code' must be a string."));
  }
  if (code.trim().length === 0) {
    return next(new HttpError(400, 'EMPTY_CODE', 'Please enter some code to review.'));
  }

  const { maxCodeChars } = getConfig();
  if (code.length > maxCodeChars) {
    return next(
      new HttpError(
        413,
        'CODE_TOO_LONG',
        `Code is too long (${code.length.toLocaleString('en-US')} characters). The limit is ${maxCodeChars.toLocaleString('en-US')}.`,
      ),
    );
  }

  const { language, mode = DEFAULT_MODE } = body;
  if (language !== undefined && (typeof language !== 'string' || !Object.hasOwn(LANGUAGES, language))) {
    return next(new HttpError(400, 'INVALID_LANGUAGE', `'language' must be one of: ${Object.keys(LANGUAGES).join(', ')}.`));
  }
  if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) {
    return next(new HttpError(400, 'INVALID_MODE', `'mode' must be one of: ${Object.keys(MODES).join(', ')}.`));
  }

  res.locals.review = { code, language: language ?? null, mode };
  return next();
}

module.exports = { requireJson, validateReview };
