/**
 * Server-side logging that can't leak credentials or user code.
 *
 * Upstream (Gemini / Redis) error messages can contain request URLs, quota
 * metadata and, in theory, credentials. Everything passed through `sanitize`
 * has secrets redacted, URLs reduced to origin + path, and is length-capped.
 * Request bodies (user code) and headers are never logged.
 */

const REDACTIONS = [
  [/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]'],
  [/([?&](?:key|token|api_key|apikey)=)[^&\s"']+/gi, '$1[REDACTED]'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]'],
  [/(x-goog-api-key["':\s]+)[^\s"',}]+/gi, '$1[REDACTED]'],
];

const MAX_LENGTH = 300;

function toText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '[unprintable]';
  }
}

function sanitize(value) {
  let text = toText(value);
  for (const [pattern, replacement] of REDACTIONS) text = text.replace(pattern, replacement);
  // Drop query strings from any URLs.
  text = text.replace(/(https?:\/\/[^\s?"']+)\?[^\s"']*/g, '$1');
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}…` : text;
}

function logError(context, err, extra = {}) {
  const fields = Object.entries(extra)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${sanitize(v)}`)
    .join(' ');
  console.error(`[${context}] ${fields}${err ? ` ${sanitize(err.name)}: ${sanitize(err.message)}` : ''}`.trim());
}

function logWarn(context, message) {
  console.warn(`[${context}] ${sanitize(message)}`);
}

module.exports = { sanitize, logError, logWarn };
