const { getConfig } = require('../config');
const { timeoutError } = require('../services/aiErrors');
const { missingSectionsAppendix } = require('../services/structuredReview');
const { sectionHeadersFor } = require('../reviewOptions');
const { toHttpError, logIfUnexpected } = require('../middleware/errorHandler');

function wantsEventStream(req) {
  return /\btext\/event-stream\b/.test(req.get('accept') || '');
}

function writeEvent(res, event, data) {
  return res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Waits until the socket can take more data, so a slow client can't make the
 * server buffer an unbounded response. Also resolves if the client goes away
 * or the request is aborted (timeout): the next read then fails and ends the stream.
 */
function waitForDrain(res, signal) {
  return new Promise((resolve) => {
    if (signal.aborted || res.destroyed) return resolve();
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      signal.removeEventListener('abort', done);
      resolve();
    };
    res.on('drain', done);
    res.on('close', done);
    signal.addEventListener('abort', done);
    return undefined;
  });
}

/** Plain strings from the AI service are Markdown (unstructured) text. */
function normaliseEvent(event) {
  return typeof event === 'string' ? { type: 'markdown', text: event } : event;
}

/** Only counts and status reach the client (no model-provided rejection text). */
function publicStructured(s, missingSections = 0) {
  if (!s) return { status: 'unstructured', findings: 0, rejected: 0, missingSections };
  return { status: s.status, findings: s.findings, rejected: s.rejected, missingSections };
}

/**
 * Report safeguard: only for a fully received, untruncated structured response.
 * Cut-off or malformed reports are left as they are (the client already marks
 * them incomplete), so a placeholder never makes them look finished.
 */
function reportAppendix(meta, markdown, mode) {
  if (!meta || meta.truncated || !meta.structured || meta.structured.status !== 'complete') return { missing: [], text: '' };
  return missingSectionsAppendix(markdown, sectionHeadersFor(mode));
}

/**
 * POST /api/ai/get-review
 *
 * - `Accept: text/event-stream` -> Server-Sent Events:
 *     `summary` { text }       the review summary
 *     `finding` { finding }    one validated finding (as soon as it is complete)
 *     `chunk`   { text }       a piece of the Markdown report
 *     `done`    { truncated, structured }
 *   If a complete response's report lacks some of the mode's required
 *   sections, those headers are appended (as a final `chunk`) with a note that
 *   the AI didn't write them; `structured.missingSections` counts them.
 *   or an `error` event `{ code, message }` if the stream fails after it started.
 * - Otherwise -> JSON `{ response, summary, findings, truncated, structured }`.
 *
 * `truncated` is true when the answer hit GEMINI_MAX_OUTPUT_TOKENS.
 * `structured` is `{ status, findings, rejected, missingSections }`; see services/structuredReview.
 *
 * Errors that happen before any output (validation, limits, Gemini rejecting the
 * request) are always returned as a normal JSON error with an HTTP status code.
 *
 * The upstream Gemini request is cancelled when the client disconnects or when
 * AI_TIMEOUT_MS elapses.
 */
function createReviewController(ai) {
  return async function getReview(req, res, next) {
    const controller = new AbortController();
    let abortReason = null;

    const timer = setTimeout(() => {
      abortReason = 'timeout';
      controller.abort();
    }, getConfig().gemini.timeoutMs);

    const onClose = () => {
      if (!res.writableFinished && !abortReason) {
        abortReason = 'client';
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      const { code, language, mode } = res.locals.review;
      const chunks = await ai.streamReview(code, { signal: controller.signal, language, mode });
      const truncated = () => Boolean(chunks.meta && chunks.meta.truncated);
      const structured = (missing = 0) => publicStructured(chunks.meta && chunks.meta.structured, missing);

      if (!wantsEventStream(req)) {
        let text = '';
        let summary = null;
        const findings = [];
        for await (const event of chunks) {
          const e = normaliseEvent(event);
          if (e.type === 'markdown') text += e.text;
          else if (e.type === 'summary') summary = e.text;
          else if (e.type === 'finding') findings.push(e.finding);
        }
        const appendix = reportAppendix(chunks.meta, text, mode);
        return res.json({
          response: text + appendix.text, summary, findings, truncated: truncated(), structured: structured(appendix.missing.length),
        });
      }

      res.status(200).set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();

      let markdown = '';
      for await (const event of chunks) {
        const e = normaliseEvent(event);
        let ok = true;
        if (e.type === 'markdown') {
          markdown += e.text;
          ok = writeEvent(res, 'chunk', { text: e.text });
        }
        else if (e.type === 'summary') ok = writeEvent(res, 'summary', { text: e.text });
        else if (e.type === 'finding') ok = writeEvent(res, 'finding', { finding: e.finding });
        if (!ok) await waitForDrain(res, controller.signal);
      }
      const appendix = reportAppendix(chunks.meta, markdown, mode);
      if (appendix.text) writeEvent(res, 'chunk', { text: appendix.text });
      writeEvent(res, 'done', { truncated: truncated(), structured: structured(appendix.missing.length) });
      return res.end();
    } catch (err) {
      if (abortReason === 'client') return undefined; // nobody is listening any more

      const error = abortReason === 'timeout' ? timeoutError() : err;
      if (!res.headersSent) return next(error);

      // Stream already started: report the failure in-band, then close.
      const httpError = toHttpError(error);
      logIfUnexpected(req, err, httpError);
      writeEvent(res, 'error', { code: httpError.code, message: httpError.message });
      return res.end();
    } finally {
      clearTimeout(timer);
      res.off('close', onClose);
    }
  };
}

module.exports = { createReviewController };
