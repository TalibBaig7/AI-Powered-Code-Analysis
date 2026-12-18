import { describe, expect, it, vi } from 'vitest';
import { streamReview, ReviewError } from './reviewClient';
import { controllableSse, jsonResponse, sseEvent, sseResponse } from '../test/sse';

const request = { code: 'let a = 1', language: 'javascript', mode: 'bugs' };

describe('streamReview', () => {
  it('sends code, language and mode and asks for SSE', async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse([sseEvent('done', { truncated: false })]));
    vi.stubGlobal('fetch', fetchMock);
    await streamReview(request);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/ai/get-review');
    expect(init.headers.Accept).toBe('text/event-stream');
    expect(JSON.parse(init.body)).toEqual(request);
  });

  it('delivers chunks in order even when events are split across network packets', async () => {
    const stream = sseEvent('chunk', { text: 'Hello ' }) + sseEvent('chunk', { text: 'world\n```js\nx\n```' }) + sseEvent('done', { truncated: true });
    // Split into awkward 7-byte pieces.
    const parts = stream.match(/[\s\S]{1,7}/g);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(parts)));
    const chunks = [];
    const result = await streamReview(request, { onChunk: (t) => chunks.push(t) });
    expect(chunks.join('')).toBe('Hello world\n```js\nx\n```');
    expect(result).toEqual({ truncated: true, structured: null });
  });

  it('delivers summary and findings events and returns the structured status', async () => {
    const finding = { id: 'F1', severity: 'high', category: 'bug', location: null, title: 't', explanation: 'e' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse([
      sseEvent('summary', { text: 'Short summary' }),
      sseEvent('finding', { finding }),
      sseEvent('chunk', { text: 'report' }),
      sseEvent('done', { truncated: false, structured: { status: 'complete', findings: 1, rejected: 0 } }),
    ])));
    const got = { summary: [], findings: [], chunks: [] };
    const result = await streamReview(request, {
      onSummary: (t) => got.summary.push(t), onFinding: (f) => got.findings.push(f), onChunk: (t) => got.chunks.push(t),
    });
    expect(got).toEqual({ summary: ['Short summary'], findings: [finding], chunks: ['report'] });
    expect(result).toEqual({ truncated: false, structured: { status: 'complete', findings: 1, rejected: 0 } });
  });

  it('rejects with the server error event after partial output', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse([
      sseEvent('chunk', { text: 'partial' }),
      sseEvent('error', { code: 'AI_TIMEOUT', message: 'The AI review took too long.' }),
    ])));
    const chunks = [];
    const err = await streamReview(request, { onChunk: (t) => chunks.push(t) }).catch((e) => e);
    expect(chunks).toEqual(['partial']);
    expect(err).toBeInstanceOf(ReviewError);
    expect(err).toMatchObject({ code: 'AI_TIMEOUT', message: 'The AI review took too long.' });
  });

  it('surfaces the backend JSON error message and status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(429, {
      error: { code: 'RATE_LIMITED', message: 'Too many review requests. Please wait 30 seconds and try again.' },
    })));
    const err = await streamReview(request).catch((e) => e);
    expect(err).toMatchObject({ code: 'RATE_LIMITED', status: 429, message: expect.stringContaining('30 seconds') });
  });

  it('falls back to a friendly message when the error body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 504 })));
    const err = await streamReview(request).catch((e) => e);
    expect(err).toMatchObject({ code: 'HTTP_ERROR', status: 504, message: 'The review took too long. Please try again.' });
  });

  it('reports network failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const err = await streamReview(request).catch((e) => e);
    expect(err).toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('reports a stream that ends without a done event as interrupted', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse([sseEvent('chunk', { text: 'a' })])));
    const err = await streamReview(request).catch((e) => e);
    expect(err).toMatchObject({ code: 'STREAM_INTERRUPTED' });
  });

  it('propagates AbortError when cancelled mid-stream', async () => {
    const controller = new AbortController();
    let sse;
    vi.stubGlobal('fetch', vi.fn((url, init) => {
      sse = controllableSse(init.signal);
      return Promise.resolve(sse.response);
    }));
    const chunks = [];
    const pending = streamReview(request, { signal: controller.signal, onChunk: (t) => chunks.push(t) });
    await vi.waitFor(() => expect(sse).toBeDefined());
    sse.push(sseEvent('chunk', { text: 'first' }));
    await vi.waitFor(() => expect(chunks).toEqual(['first']));
    controller.abort();
    const err = await pending.catch((e) => e);
    expect(err.name).toBe('AbortError');
  });

  it('accepts a non-streaming JSON response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, {
      response: 'All good', summary: 'S', findings: [{ id: 'F1' }], truncated: false, structured: { status: 'complete' },
    })));
    const chunks = [];
    const findings = [];
    const result = await streamReview(request, { onChunk: (t) => chunks.push(t), onFinding: (f) => findings.push(f) });
    expect(chunks).toEqual(['All good']);
    expect(findings).toEqual([{ id: 'F1' }]);
    expect(result).toEqual({ truncated: false, structured: { status: 'complete' } });
  });
});
