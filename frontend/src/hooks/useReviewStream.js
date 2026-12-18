import { useCallback, useEffect, useRef, useState } from 'react';
import { streamReview as defaultStreamReview } from '../api/reviewClient';

/**
 * Review lifecycle:
 *   idle -> streaming -> done | cancelled | error
 *
 * State: the Markdown report `text`, the structured `summary` and `findings`,
 * `structured` (status/counts from the server), and the exact `request`
 * (including the code snapshot) the review belongs to. `id` increments for
 * every new review.
 *
 * Text that arrives during streaming is buffered and flushed to React state at
 * most every FLUSH_MS, so a fast stream causes ~20 renders/second, not one per
 * chunk. Partial text is kept when a review is cancelled or fails.
 */
export const FLUSH_MS = 50;

const INITIAL = {
  id: 0, status: 'idle', text: '', summary: null, findings: [], structured: null, error: null, truncated: false, request: null,
};

export function useReviewStream({ streamReview = defaultStreamReview } = {}) {
  const [state, setState] = useState(INITIAL);
  const controllerRef = useRef(null);
  const bufferRef = useRef('');
  const timerRef = useRef(null);

  const flush = useCallback(() => {
    timerRef.current = null;
    const pending = bufferRef.current;
    if (!pending) return;
    bufferRef.current = '';
    setState((s) => ({ ...s, text: s.text + pending }));
  }, []);

  const scheduleFlush = useCallback(() => {
    if (timerRef.current === null) timerRef.current = setTimeout(flush, FLUSH_MS);
  }, [flush]);

  const finishWith = useCallback(
    (patch) => {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      const pending = bufferRef.current;
      bufferRef.current = '';
      setState((s) => ({ ...s, ...patch, text: s.text + pending }));
    },
    [],
  );

  const start = useCallback(
    async (request) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      clearTimeout(timerRef.current);
      timerRef.current = null;
      bufferRef.current = '';
      setState((s) => ({ ...INITIAL, id: s.id + 1, status: 'streaming', request }));

      try {
        const result = await streamReview(request, {
          signal: controller.signal,
          onChunk: (text) => {
            if (controllerRef.current !== controller) return;
            bufferRef.current += text;
            scheduleFlush();
          },
          // Structured events are infrequent, so they update state directly.
          onSummary: (summary) => {
            if (controllerRef.current === controller) setState((s) => ({ ...s, summary }));
          },
          onFinding: (finding) => {
            if (controllerRef.current === controller) setState((s) => ({ ...s, findings: [...s.findings, finding] }));
          },
        });
        if (controllerRef.current !== controller) return;
        finishWith({
          status: 'done',
          truncated: Boolean(result && result.truncated),
          structured: (result && result.structured) || null,
        });
      } catch (err) {
        if (controllerRef.current !== controller) return; // superseded by a newer review
        if (err && err.name === 'AbortError') finishWith({ status: 'cancelled' });
        else finishWith({ status: 'error', error: { code: err.code || 'UNKNOWN_ERROR', message: err.message || 'Something went wrong.' } });
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }
    },
    [streamReview, scheduleFlush, finishWith],
  );

  const stop = useCallback(() => controllerRef.current?.abort(), []);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    bufferRef.current = '';
    setState((s) => ({ ...INITIAL, id: s.id + 1 }));
  }, []);

  // Cancel any in-flight review and pending flush on unmount.
  useEffect(
    () => () => {
      controllerRef.current?.abort();
      clearTimeout(timerRef.current);
    },
    [],
  );

  return { ...state, isStreaming: state.status === 'streaming', start, stop, reset };
}
