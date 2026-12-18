import { describe, expect, it } from 'vitest';
import { buildMarkdownExport, isValidLocation, locationLabel, sortFindings } from './findings';

describe('findings helpers', () => {
  it('validates line ranges against the code', () => {
    expect(isValidLocation({ startLine: 1, endLine: 3 }, 3)).toBe(true);
    expect(isValidLocation({ startLine: 2, endLine: 4 }, 3)).toBe(false);
    expect(isValidLocation({ startLine: 0, endLine: 1 }, 3)).toBe(false);
    expect(isValidLocation({ startLine: 3, endLine: 2 }, 3)).toBe(false);
    expect(isValidLocation({ startLine: 1.5, endLine: 2 }, 3)).toBe(false);
    expect(isValidLocation(null, 3)).toBe(false);
  });

  it('labels locations honestly', () => {
    expect(locationLabel(null)).toBe('No exact location');
    expect(locationLabel({ startLine: 4, endLine: 4, verified: true })).toBe('Line 4');
    expect(locationLabel({ startLine: 4, endLine: 6, verified: false })).toBe('Lines 4–6 (approximate)');
  });

  it('sorts by severity then line', () => {
    const out = sortFindings([
      { id: 'a', severity: 'low', location: { startLine: 1 } },
      { id: 'b', severity: 'critical', location: null },
      { id: 'c', severity: 'low', location: null },
      { id: 'd', severity: 'critical', location: { startLine: 9 } },
    ]);
    expect(out.map((f) => f.id)).toEqual(['d', 'b', 'a', 'c']);
  });

  it('exports summary, findings and report to Markdown with the AI disclaimer', () => {
    const md = buildMarkdownExport({
      title: 'Security Review', languageLabel: 'Go', statusNote: null, summary: 'Sum.', report: '## Report body',
      findings: [{ id: 'F1', severity: 'high', category: 'security', location: { startLine: 2, endLine: 2, verified: true }, title: 'T', explanation: 'E', suggestion: 'S', fixedCode: 'x()' }],
    });
    expect(md).toContain('# Security Review');
    expect(md).toContain('not been verified by a compiler');
    expect(md).toContain('### F1 · High · Security: T');
    expect(md).toContain('*Line 2*');
    expect(md).toContain('```\nx()\n```');
    expect(md).toContain('## Report body');
  });
});
