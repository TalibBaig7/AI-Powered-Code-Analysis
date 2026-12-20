import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useReviewStream } from './useReviewStream';

/** A fake streamReview whose chunks/outcome the test controls. */
function controllable() {
  const calls = [];
  const streamReview = (request, { signal, onChunk, onSummary, onFinding }) =>
    new Promise((resolve, reject) => {
      const call = { request, onChunk, onSummary, onFinding, resolve, reject, signal };
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      calls.push(call);
    });
  return { streamReview, calls };
}

const req = { code: 'x', language: 'python', mode: 'general' };

describe('useReviewStream', () => {
  it('streams text progressively, then completes', async () => {
    const fake = controllable();
    const { result } = renderHook(() => useReviewStream({ streamReview: fake.streamReview }));
    act(() => { result.current.start(req); });
    expect(result.current.status).toBe('streaming');
    expect(result.current.request).toEqual(req);

    act(() => fake.calls[0].onChunk('## Review'));
    await waitFor(() => expect(result.current.text).toBe('## Review'));
    act(() => fake.calls[0].onChunk(' more'));
    await act(async () => fake.calls[0].resolve({ truncated: true }));

    expect(result.current.status).toBe('done');
    expect(result.current.text).toBe('## Review more');
    expect(result.current.truncated).toBe(true);
    expect(result.current.isStreaming).toBe(false);
  });

  it('collects summary, findings and structured status; a new review resets them', async () => {
    const fake = controllable();
    const { result } = renderHook(() => useReviewStream({ streamReview: fake.streamReview }));
    act(() => { result.current.start(req); });
    const firstId = result.current.id;
    act(() => {
      fake.calls[0].onSummary('S');
      fake.calls[0].onFinding({ id: 'F1' });
      fake.calls[0].onFinding({ id: 'F2' });
    });
    await act(async () => fake.calls[0].resolve({ truncated: false, structured: { status: 'complete', findings: 2, rejected: 0 } }));
    expect(result.current.summary).toBe('S');
    expect(result.current.findings.map((f) => f.id)).toEqual(['F1', 'F2']);
    expect(result.current.structured.status).toBe('complete');

    act(() => { result.current.start(req); });
    expect(result.current.id).toBe(firstId + 1);
    expect(result.current.findings).toEqual([]);
    expect(result.current.summary).toBeNull();
  });

  it('cancelled review keeps the findings received so far', async () => {
    const fake = controllable();
    const { result } = renderHook(() => useReviewStream({ streamReview: fake.streamReview }));
    act(() => { result.current.start(req); });
    act(() => fake.calls[0].onFinding({ id: 'F1' }));
    await act(async () => result.current.stop());
    expect(result.current.status).toBe('cancelled');
    expect(result.current.findings).toHaveLength(1);
  });

  it('batches rapid chunks instead of rendering once per chunk', async () => {
    const fake = controllable();
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useReviewStream({ streamReview: fake.streamReview });
    });
    act(() => { result.current.start(req); });
    const before = renders;
    // Each chunk arrives in its own task, as separate network reads would.
    for (let i = 0; i < 50; i += 1) {
      await act(async () => { fake.calls[0].onChunk('x'); });
    }
    await waitFor(() => expect(result.current.text).toHaveLength(50));
    expect(renders - before).toBeLessThan(10);
  });

  it('Stop cancels the request and keeps the partial text', async () => {
    const fake = controllable();
    const { result } = renderHook(() => useReviewStream({ streamReview: fake.streamReview }));
    act(() => { result.current.start(req); });
    act(() => fake.calls[0].onChunk('partial review'));
    await act(async () => result.current.stop());
    expect(fake.calls[0].signal.aborted).toBe(true);
    expect(result.current.status).toBe('cancelled');
    expect(result.current.text).toBe('partial review');
  });

  it('keeps partial text and the server message when the stream fails', async () => {
    const fake = controllable();
    const { result } = renderHook(() => useReviewStream({ streamReview: fake.streamReview }));
    act(() => { result.current.start(req); });
    act(() => fake.calls[0].onChunk('half a review'));
    await act(async () => fake.calls[0].reject(Object.assign(new Error('The connection was interrupted.'), { code: 'STREAM_INTERRUPTED' })));
    expect(result.current.status).toBe('error');
    expect(result.current.text).toBe('half a review');
    expect(result.current.error).toEqual({ code: 'STREAM_INTERRUPTED', message: 'The connection was interrupted.' });
  });

  it('a new review supersedes the previous one and ignores its late chunks', async () => {
    const fake = controllable();
    const { result } = renderHook(() => useReviewStream({ streamReview: fake.streamReview }));
    act(() => { result.current.start(req); });
    act(() => { result.current.start({ ...req, mode: 'security' }); });
    expect(fake.calls[0].signal.aborted).toBe(true);
    act(() => fake.calls[0].onChunk('stale'));
    act(() => fake.calls[1].onChunk('fresh'));
    await act(async () => fake.calls[1].resolve({ truncated: false }));
    expect(result.current.text).toBe('fresh');
    expect(result.current.status).toBe('done');
  });

  it('aborts the in-flight review on unmount', () => {
    const fake = controllable();
    const { result, unmount } = renderHook(() => useReviewStream({ streamReview: fake.streamReview }));
    act(() => { result.current.start(req); });
    unmount();
    expect(fake.calls[0].signal.aborted).toBe(true);
  });
});
