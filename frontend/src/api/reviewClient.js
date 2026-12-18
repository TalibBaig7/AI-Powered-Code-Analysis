/**
 * Client for POST /api/ai/get-review with Server-Sent Events streaming.
 *
 * Callbacks: `onChunk(text)` for each piece of the Markdown report,
 * `onSummary(text)` and `onFinding(finding)` for structured results.
 * Resolves with `{ truncated, structured }` when the stream completes; rejects
 * with a ReviewError carrying the backend's `{ error: { code, message } }`, or an
 * AbortError if `signal` is aborted.
 */

export class ReviewError extends Error {
  constructor(message, code = 'UNKNOWN_ERROR', status) {
    super(message);
    this.name = 'ReviewError';
    this.code = code;
    this.status = status;
  }
}

const FALLBACK_MESSAGES = {
  413: 'Your code is too long to review.',
  429: 'Too many requests. Please wait a moment and try again.',
  502: 'The AI service could not be reached. Please try again.',
  503: 'The service is temporarily unavailable. Please try again shortly.',
  504: 'The review took too long. Please try again.',
};

async function errorFromResponse(res) {
  try {
    const body = await res.json();
    if (body && body.error && body.error.message) {
      return new ReviewError(body.error.message, body.error.code, res.status);
    }
  } catch {
    // Not JSON (e.g. a proxy error page): fall through to a generic message.
  }
  return new ReviewError(
    FALLBACK_MESSAGES[res.status] || `Request failed (HTTP ${res.status}). Please try again.`,
    'HTTP_ERROR',
    res.status,
  );
}

function parseEvent(block) {
  let event = 'message';
  const data = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (data.length === 0) return null;
  return { event, data: JSON.parse(data.join('\n')) };
}

export async function streamReview({ code, language, mode }, { onChunk, onSummary, onFinding, signal } = {}) {
  let res;
  try {
    res = await fetch('/api/ai/get-review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ code, language, mode }),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ReviewError('Unable to reach the server. Check your connection and try again.', 'NETWORK_ERROR');
  }

  if (!res.ok) throw await errorFromResponse(res);

  // A non-streaming JSON response is still accepted.
  if (!(res.headers.get('content-type') || '').includes('text/event-stream')) {
    const body = await res.json();
    if (body.summary) onSummary?.(body.summary);
    for (const f of Array.isArray(body.findings) ? body.findings : []) onFinding?.(f);
    onChunk?.(body.response || '');
    return { truncated: Boolean(body.truncated), structured: body.structured || null };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      let result;
      try {
        result = await reader.read();
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        throw new ReviewError('The connection was interrupted before the review finished.', 'STREAM_INTERRUPTED');
      }
      if (result.done) break;

      buffer += decoder.decode(result.value, { stream: true }).replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const parsed = parseEvent(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        if (!parsed) continue;
        if (parsed.event === 'chunk') onChunk?.(parsed.data.text || '');
        else if (parsed.event === 'summary') onSummary?.(parsed.data.text || '');
        else if (parsed.event === 'finding' && parsed.data.finding) onFinding?.(parsed.data.finding);
        else if (parsed.event === 'error') throw new ReviewError(parsed.data.message, parsed.data.code);
        else if (parsed.event === 'done') {
          return { truncated: Boolean(parsed.data && parsed.data.truncated), structured: (parsed.data && parsed.data.structured) || null };
        }
      }
    }
  } finally {
    // Release the connection if we stopped reading early (done/error event).
    reader.cancel().catch(() => {});
  }

  throw new ReviewError('The connection was interrupted before the review finished.', 'STREAM_INTERRUPTED');
}
