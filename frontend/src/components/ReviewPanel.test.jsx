import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReviewPanel } from './ReviewPanel';

const base = { id: 1, status: 'idle', text: '', summary: null, findings: [], structured: null, error: null, truncated: false, request: null };
const renderPanel = (review) => render(<ReviewPanel review={{ ...base, ...review }} mode="security" onNavigate={() => {}} onRerun={() => {}} />);
const showReport = () => fireEvent.click(screen.getByRole('tab', { name: /Report/ }));

describe('ReviewPanel states', () => {
  it('idle: empty state names the selected mode; actions disabled', () => {
    renderPanel({});
    expect(screen.getByText('Ready to review your code')).toBeTruthy();
    expect(screen.getByText('Security Review')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy report' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Download as Markdown' }).disabled).toBe(true);
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('streaming without text: busy, badge, waiting states', async () => {
    const { container } = renderPanel({ status: 'streaming' });
    expect(screen.getByText('Reviewing…')).toBeTruthy();
    expect(container.querySelector('.review-content').getAttribute('aria-busy')).toBe('true');
    expect(await screen.findByText('Looking for issues…')).toBeTruthy();
    showReport();
    expect(container.querySelector('.skeleton')).toBeTruthy();
  });

  it('streaming with text: content shown progressively, actions still disabled', async () => {
    renderPanel({ status: 'streaming', text: '## Security Summary\nLooks fine so far' });
    showReport();
    expect(await screen.findByRole('heading', { name: 'Security Summary' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy report' }).disabled).toBe(true);
  });

  it('done: success badge, actions enabled, no incomplete notice', async () => {
    renderPanel({ status: 'done', text: 'All good', structured: { status: 'complete', findings: 0, rejected: 0 } });
    expect(screen.getByText('Complete')).toBeTruthy();
    showReport();
    expect(await screen.findByText('All good')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy report' }).disabled).toBe(false);
    expect(screen.queryByText(/incomplete/)).toBeNull();
  });

  it('done but truncated: warns that the review may be cut off', () => {
    renderPanel({ status: 'done', text: 'Long review', truncated: true });
    expect(screen.getByText(/maximum length/)).toBeTruthy();
  });

  it('cancelled: keeps partial text and marks it incomplete', async () => {
    renderPanel({ status: 'cancelled', text: 'Partial findings' });
    expect(screen.getByText('Stopped')).toBeTruthy();
    expect(screen.getByText('Review stopped — the content below is incomplete.')).toBeTruthy();
    showReport();
    expect(await screen.findByText('Partial findings')).toBeTruthy();
  });

  it('error: alert with the server message, partial text kept', async () => {
    renderPanel({ status: 'error', text: 'Half', error: { code: 'AI_TIMEOUT', message: 'The AI review took too long.' } });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Review failed — the content below is incomplete.');
    expect(alert.textContent).toContain('The AI review took too long.');
    showReport();
    expect(await screen.findByText('Half')).toBeTruthy();
  });

  it('error without output: plain failure alert', () => {
    renderPanel({ status: 'error', error: { code: 'RATE_LIMITED', message: 'Too many review requests.' } });
    expect(screen.getByRole('alert').textContent).toContain('Too many review requests.');
  });
});

describe('ReviewPanel views', () => {
  it('opens on Findings by default, and on Report for Code Explanation', () => {
    renderPanel({ status: 'done', request: { code: 'x', language: 'go', mode: 'security' } });
    expect(screen.getByRole('tab', { name: /Findings/ }).getAttribute('aria-selected')).toBe('true');
    render(<ReviewPanel review={{ ...base, status: 'done', request: { code: 'x', language: 'go', mode: 'explain' } }} mode="explain" onNavigate={() => {}} />);
    expect(screen.getAllByRole('tab', { name: /Report/ })[1].getAttribute('aria-selected')).toBe('true');
  });

  it('view tabs support arrow-key navigation', () => {
    renderPanel({ status: 'done' });
    const findingsTab = screen.getByRole('tab', { name: /Findings/ });
    fireEvent.keyDown(findingsTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /Report/ }).getAttribute('aria-selected')).toBe('true');
  });
});
