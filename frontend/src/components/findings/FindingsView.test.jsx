import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FindingsView } from './FindingsView';

const f = (over) => ({
  id: 'F1', severity: 'high', category: 'bug', location: { startLine: 3, endLine: 4, verified: true },
  title: 'Off-by-one', explanation: 'Reads past the end.', suggestion: 'Use <', fixedCode: 'for (i = 0; i < n; i++)', ...over,
});

const FINDINGS = [
  f(),
  f({ id: 'F2', severity: 'critical', category: 'security', title: 'SQL injection', location: { startLine: 9, endLine: 9, verified: true } }),
  f({ id: 'F3', severity: 'low', category: 'readability', title: 'Unclear name', location: null, fixedCode: null }),
  f({ id: 'F4', severity: 'medium', category: 'bug', title: 'Approximate one', location: { startLine: 5, endLine: 6, verified: false } }),
];

const done = { status: 'complete', findings: 4, rejected: 0 };
const setup = (review = {}, props = {}) => {
  const onNavigate = vi.fn();
  const onRerun = vi.fn();
  render(
    <FindingsView
      review={{ status: 'done', summary: 'Two serious issues.', findings: FINDINGS, structured: done, truncated: false, ...review }}
      stale={false}
      onNavigate={onNavigate}
      onRerun={onRerun}
      onShowReport={() => {}}
      language="javascript"
      {...props}
    />,
  );
  return { onNavigate, onRerun };
};
const titles = () => within(screen.getByRole('list', { name: 'Findings' })).getAllByRole('button', { expanded: false }).map((b) => b.querySelector('.finding-title').textContent);

describe('FindingsView', () => {
  it('shows the summary, counts by severity and category, sorted by severity', () => {
    setup();
    expect(screen.getByText('Two serious issues.')).toBeTruthy();
    const chips = screen.getByRole('group', { name: 'Filter by severity' });
    expect(within(chips).getByRole('button', { name: /Critical 1/ })).toBeTruthy();
    expect(within(chips).getByRole('button', { name: /High 1/ })).toBeTruthy();
    expect(screen.getByText(/4 findings · Bug 2 · Security 1 · Readability 1/)).toBeTruthy();
    expect(titles()).toEqual(['SQL injection', 'Off-by-one', 'Approximate one', 'Unclear name']);
  });

  it('labels findings as unverified AI suggestions', () => {
    setup();
    expect(screen.getByText(/not results from a compiler, linter or static analyser/)).toBeTruthy();
  });

  it('filters by severity (multi-select) and category, and clears filters', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: /Critical 1/ }));
    expect(titles()).toEqual(['SQL injection']);
    expect(screen.getByRole('button', { name: /Critical 1/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /Low 1/ }));
    expect(titles()).toEqual(['SQL injection', 'Unclear name']);

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    fireEvent.change(screen.getByLabelText('Filter by category'), { target: { value: 'bug' } });
    expect(titles()).toEqual(['Off-by-one', 'Approximate one']);

    fireEvent.click(screen.getByRole('button', { name: /Critical 1/ }));
    expect(screen.getByText('No findings match these filters.')).toBeTruthy();
  });

  it('expands and collapses findings; expand all', () => {
    setup();
    const header = screen.getByRole('button', { name: /SQL injection/ });
    expect(header.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(header.getAttribute('aria-controls')).hidden).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(screen.getAllByRole('button', { expanded: true })).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(screen.queryAllByRole('button', { expanded: true })).toHaveLength(0);
  });

  it('navigates to the finding lines; findings without a location cannot navigate', () => {
    const { onNavigate } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go to lines 3–4' }));
    expect(onNavigate).toHaveBeenCalledWith({ startLine: 3, endLine: 4, verified: true });
    expect(screen.getByRole('button', { name: 'No location' }).disabled).toBe(true);
    expect(screen.getByText('Lines 5–6 (approximate)')).toBeTruthy();
  });

  it('copies the suggested fix (corrected code, else the suggestion)', async () => {
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy suggested fix for F1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy suggested fix for F3' }));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText.mock.calls.map((c) => c[0])).toEqual(['for (i = 0; i < n; i++)', 'Use <']);
  });

  it('stale findings: notice, re-run option, navigation disabled', () => {
    const { onRerun } = setup({}, { stale: true });
    expect(screen.getByText('The code has changed since this review.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review the current code' }));
    expect(onRerun).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(screen.getByRole('button', { name: 'Go to lines 3–4' }).disabled).toBe(true);
  });

  it.each([
    ['cancelled', { status: 'cancelled' }, /stopped, so this list may be incomplete/],
    ['failed', { status: 'error' }, /failed before it finished/],
    ['truncated', { truncated: true }, /cut off, so this list may be incomplete/],
    ['partial JSON', { structured: { status: 'partial', findings: 1, rejected: 0 } }, /cut off/],
    ['malformed JSON', { structured: { status: 'invalid', findings: 1, rejected: 0 } }, /malformed/],
  ])('incomplete review (%s) is clearly marked', (_, review, text) => {
    setup(review);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('reports discarded (invalid) findings', () => {
    setup({ structured: { status: 'complete', findings: 4, rejected: 2 } });
    expect(screen.getByText('2 findings were discarded because they failed validation.')).toBeTruthy();
  });

  it('empty state only when the structured review completed with no findings', () => {
    setup({ findings: [], structured: { status: 'complete', findings: 0, rejected: 0 } });
    expect(screen.getByText('No issues reported.')).toBeTruthy();
    expect(screen.getByText(/not a guarantee/)).toBeTruthy();
  });

  it('no "no issues" claim when the review was incomplete', () => {
    setup({ findings: [], status: 'cancelled', structured: null });
    expect(screen.queryByText('No issues reported.')).toBeNull();
  });

  it('unstructured responses point to the report', () => {
    const onShowReport = vi.fn();
    render(<FindingsView review={{ status: 'done', findings: [], structured: { status: 'unstructured', findings: 0, rejected: 0 } }} onShowReport={onShowReport} onNavigate={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Read the full report' }));
    expect(onShowReport).toHaveBeenCalled();
  });

  it('renders model text as plain text, never HTML', () => {
    setup({ findings: [f({ title: '<img src=x onerror=alert(1)>', explanation: '<script>bad()</script>' })] });
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(document.querySelector('.findings-view img, .findings-view script')).toBeNull();
    expect(screen.getByText('<script>bad()</script>')).toBeTruthy();
  });
});
