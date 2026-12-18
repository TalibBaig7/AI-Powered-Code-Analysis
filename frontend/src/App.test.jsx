import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from './App';
import { STORAGE_KEY } from './hooks/usePersistence';
import { controllableSse, jsonResponse, sseEvent, sseResponse } from './test/sse';

// Monaco needs real browser layout; a textarea stands in for it in jsdom. It
// records the findings it would mark and the ranges it is asked to reveal.
const reveals = [];
vi.mock('./components/editor/MonacoEditor', async () => {
  const { useEffect } = await vi.importActual('react');
  return {
    default: function FakeMonaco({ value, onChange, ariaLabel, findings, apiRef }) {
      useEffect(() => {
        if (apiRef) apiRef.current = { reveal: (s, e) => { reveals.push([s, e]); return true; } };
      });
      return (
        <>
          <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />
          <output data-testid="markers">{(findings || []).filter((f) => f.location).map((f) => f.id).join(',')}</output>
        </>
      );
    },
  };
});

const editor = () => screen.getByRole('textbox', { name: /Code editor/ });
const reviewButton = () => screen.getByRole('button', { name: /Review Code|Analyzing/ });

beforeEach(() => {
  reveals.length = 0;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse([
    sseEvent('chunk', { text: '## 🔍 Code Analysis\nFine.' }),
    sseEvent('done', { truncated: false }),
  ])));
});

describe('App', () => {
  it('sends the selected language and mode and streams the review in', async () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'python' } });
    fireEvent.change(screen.getByLabelText('Review mode'), { target: { value: 'security' } });
    fireEvent.change(await screen.findByRole('textbox', { name: /Code editor, Python/ }), { target: { value: 'print(1)' } });
    fireEvent.click(reviewButton());

    fireEvent.click(await screen.findByRole('tab', { name: /Report/ }));
    expect(await screen.findByRole('heading', { name: /Code Analysis/ })).toBeTruthy();
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ code: 'print(1)', language: 'python', mode: 'security' });
    expect(screen.getByText('Complete')).toBeTruthy();
  });

  it('Ctrl/Cmd+Enter submits a review', async () => {
    render(<App />);
    await screen.findByRole('textbox', { name: /Code editor/ });
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  });

  it('Stop cancels the request and marks the partial review incomplete', async () => {
    let sse;
    fetch.mockImplementation((url, init) => {
      sse = controllableSse(init.signal);
      return Promise.resolve(sse.response);
    });
    render(<App />);
    await screen.findByRole('textbox', { name: /Code editor/ });
    fireEvent.click(reviewButton());
    await waitFor(() => expect(sse).toBeDefined());
    act(() => sse.push(sseEvent('chunk', { text: 'Partial insight' })));
    fireEvent.click(await screen.findByRole('tab', { name: /Report/ }));
    expect(await screen.findByText('Partial insight')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText('Review stopped — the content below is incomplete.')).toBeTruthy();
    expect(screen.getByText('Partial insight')).toBeTruthy();
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('shows the backend error message', async () => {
    fetch.mockResolvedValue(jsonResponse(429, { error: { code: 'RATE_LIMITED', message: 'Too many review requests. Please wait 12 seconds and try again.' } }));
    render(<App />);
    await screen.findByRole('textbox', { name: /Code editor/ });
    fireEvent.click(reviewButton());
    expect((await screen.findByRole('alert')).textContent).toContain('Please wait 12 seconds');
  });

  it('shows line/character counts and blocks over-limit or empty code', async () => {
    render(<App />);
    fireEvent.change(await screen.findByRole('textbox', { name: /Code editor/ }), { target: { value: 'a\nb' } });
    expect(screen.getByText(/2 lines · 3 \/ 20,000 characters/)).toBeTruthy();
    fireEvent.change(editor(), { target: { value: 'x'.repeat(20001) } });
    expect(screen.getByText(/too long to review/)).toBeTruthy();
    expect(reviewButton().disabled).toBe(true);
    fireEvent.change(editor(), { target: { value: '   ' } });
    expect(reviewButton().disabled).toBe(true);
  });

  it('clear editor empties the code', async () => {
    render(<App />);
    await screen.findByRole('textbox', { name: /Code editor/ });
    fireEvent.click(screen.getByRole('button', { name: 'Clear editor' }));
    expect(editor().value).toBe('');
  });

  it('full screen toggles and Escape exits', async () => {
    const { container } = render(<App />);
    await screen.findByRole('textbox', { name: /Code editor/ });
    fireEvent.click(screen.getByRole('button', { name: 'Full screen editor' }));
    expect(container.querySelector('.editor-panel.is-fullscreen')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(container.querySelector('.editor-panel.is-fullscreen')).toBeNull();
  });

  describe('local persistence', () => {
    it('saves nothing unless the user opts in', async () => {
      render(<App />);
      fireEvent.change(await screen.findByRole('textbox', { name: /Code editor/ }), { target: { value: 'secret()' } });
      await new Promise((r) => setTimeout(r, 500));
      expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    });

    it('opt-in saves code, language and mode; they are restored on reload', async () => {
      const { unmount } = render(<App />);
      fireEvent.click(screen.getByRole('checkbox', { name: /Remember my code/ }));
      fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'go' } });
      fireEvent.change(screen.getByLabelText('Review mode'), { target: { value: 'refactor' } });
      fireEvent.change(await screen.findByRole('textbox', { name: /Code editor/ }), { target: { value: 'package main' } });
      await waitFor(() => expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY))).toMatchObject({
        remember: true, code: 'package main', language: 'go', mode: 'refactor',
      }));
      unmount();

      render(<App />);
      expect((await screen.findByRole('textbox', { name: /Code editor, Go/ })).value).toBe('package main');
      expect(screen.getByLabelText('Review mode').value).toBe('refactor');
      expect(screen.getByRole('checkbox', { name: /Remember my code/ }).checked).toBe(true);
    });

    it('"Clear saved data" deletes storage and turns saving off', async () => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ remember: true, code: 'old', language: 'go', mode: 'bugs' }));
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: 'Clear saved data' }));
      expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
      expect(screen.getByRole('checkbox', { name: /Remember my code/ }).checked).toBe(false);
    });

    it('ignores tampered saved values', async () => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ remember: true, code: 'x', language: 'evil', mode: '__proto__' }));
      render(<App />);
      expect(screen.getByLabelText('Language').value).toBe('javascript');
      expect(screen.getByLabelText('Review mode').value).toBe('general');
    });
  });

  describe('structured findings', () => {
    const CODE = 'line1\nline2\nline3\nline4';
    const located = { id: 'F1', severity: 'high', category: 'bug', location: { startLine: 2, endLine: 3, verified: true }, title: 'Bug on line 2', explanation: 'e', suggestion: 's', fixedCode: null };
    const unlocated = { ...located, id: 'F2', title: 'General concern', location: null, severity: 'low' };
    const structuredStream = () => sseResponse([
      sseEvent('summary', { text: 'One bug.' }),
      sseEvent('finding', { finding: located }),
      sseEvent('finding', { finding: unlocated }),
      sseEvent('chunk', { text: 'See F1.' }),
      sseEvent('done', { truncated: false, structured: { status: 'complete', findings: 2, rejected: 0 } }),
    ]);

    async function reviewCode() {
      fetch.mockResolvedValue(structuredStream());
      render(<App />);
      fireEvent.change(await screen.findByRole('textbox', { name: /Code editor/ }), { target: { value: CODE } });
      fireEvent.click(reviewButton());
      await screen.findByText('Bug on line 2');
    }

    it('marks located findings in the editor and announces the count', async () => {
      await reviewCode();
      expect(screen.getByTestId('markers').textContent).toBe('F1');
      expect(screen.getByText('1 AI finding highlighted')).toBeTruthy();
      expect(screen.getByText(/Review complete\. 2 findings\./)).toBeTruthy();
    });

    it('clicking a finding reveals its lines in the editor', async () => {
      await reviewCode();
      fireEvent.click(screen.getByRole('button', { name: /Bug on line 2/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Go to lines 2–3' }));
      expect(reveals).toEqual([[2, 3]]);
    });

    it('editing the reviewed code makes findings stale: markers cleared, navigation disabled', async () => {
      await reviewCode();
      fireEvent.change(editor(), { target: { value: `${CODE}\nline5` } });
      expect(screen.getByTestId('markers').textContent).toBe('');
      expect(screen.getByText('The code has changed since this review.')).toBeTruthy();
      expect(screen.getByText('Findings outdated: code changed')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Bug on line 2/ }));
      expect(screen.getByRole('button', { name: 'Go to lines 2–3' }).disabled).toBe(true);

      // Restoring the exact reviewed snapshot brings them back.
      fireEvent.change(editor(), { target: { value: CODE } });
      expect(screen.getByTestId('markers').textContent).toBe('F1');
    });

    it('findings never modify the code', async () => {
      await reviewCode();
      fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
      for (const b of screen.getAllByRole('button', { name: /Copy suggested fix/ })) fireEvent.click(b);
      expect(editor().value).toBe(CODE);
    });
  });

  it('privacy notice mentions Gemini and credentials', () => {
    render(<App />);
    expect(screen.getByText(/sent to Google Gemini/).textContent).toMatch(/credentials/);
  });
});

describe('App on mobile', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn((query) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  it('uses accessible tabs and switches to the review tab on submit', async () => {
    render(<App />);
    const codeTab = screen.getByRole('tab', { name: 'Code' });
    expect(codeTab.getAttribute('aria-selected')).toBe('true');
    await screen.findByRole('textbox', { name: /Code editor/ });
    fireEvent.click(reviewButton());
    await waitFor(() => expect(screen.getByRole('tab', { name: /^Review/ }).getAttribute('aria-selected')).toBe('true'));
    fireEvent.keyDown(screen.getByRole('tab', { name: /^Review/ }), { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Code' }).getAttribute('aria-selected')).toBe('true');
  });

  it('navigating to a finding switches back to the Code tab', async () => {
    const finding = { id: 'F1', severity: 'high', category: 'bug', location: { startLine: 1, endLine: 1, verified: true }, title: 'Mobile bug', explanation: 'e', suggestion: 's', fixedCode: null };
    fetch.mockResolvedValue(sseResponse([sseEvent('finding', { finding }), sseEvent('done', { truncated: false, structured: { status: 'complete', findings: 1, rejected: 0 } })]));
    render(<App />);
    await screen.findByRole('textbox', { name: /Code editor/ });
    fireEvent.click(reviewButton());
    fireEvent.click(await screen.findByRole('button', { name: /Mobile bug/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Go to line 1' }));
    expect(screen.getByRole('tab', { name: 'Code' }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(reveals).toEqual([[1, 1]]));
  });
});
