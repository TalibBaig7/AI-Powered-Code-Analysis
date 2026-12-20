import { categoryLabel, severityLabel, severityRank } from '../config/options';

/** Most severe first, then by line (findings without a location last). */
export function sortFindings(findings) {
  return [...findings].sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      (a.location?.startLine ?? Infinity) - (b.location?.startLine ?? Infinity),
  );
}

export function countBy(findings, key) {
  const counts = {};
  for (const f of findings) counts[f[key]] = (counts[f[key]] || 0) + 1;
  return counts;
}

export function locationLabel(location) {
  if (!location) return 'No exact location';
  const { startLine, endLine, verified } = location;
  const lines = startLine === endLine ? `Line ${startLine}` : `Lines ${startLine}–${endLine}`;
  return verified ? lines : `${lines} (approximate)`;
}

/**
 * Checks a location against the reviewed code before it's used in the editor.
 * (The server validates too; this guards against any mismatch.)
 */
export function isValidLocation(location, lineCount) {
  if (!location) return false;
  const { startLine: s, endLine: e } = location;
  return Number.isInteger(s) && Number.isInteger(e) && s >= 1 && e >= s && e <= lineCount;
}

/** Plain-text fix for the clipboard: corrected code if present, else the suggestion. */
export function fixText(finding) {
  return finding.fixedCode || finding.suggestion || '';
}

/** Markdown export containing the summary, findings and the full report. */
export function buildMarkdownExport({ title, languageLabel, statusNote, summary, findings, report }) {
  const out = [`# ${title}`, '', `- Language: ${languageLabel}`, `- Generated: ${new Date().toLocaleString()}`];
  if (statusNote) out.push(`- Status: ${statusNote}`);
  out.push('- Findings are AI-generated suggestions and have not been verified by a compiler or static analyser.', '');
  if (summary) out.push('## Summary', '', summary, '');
  if (findings.length) {
    out.push(`## Findings (${findings.length})`, '');
    for (const f of sortFindings(findings)) {
      out.push(`### ${f.id} · ${severityLabel(f.severity)} · ${categoryLabel(f.category)}: ${f.title}`, '');
      out.push(`*${locationLabel(f.location)}*`, '', f.explanation, '');
      if (f.suggestion) out.push(`**Suggested fix:** ${f.suggestion}`, '');
      if (f.fixedCode) out.push('```', f.fixedCode, '```', '');
    }
  }
  if (report) out.push('## Report', '', report, '');
  return out.join('\n');
}
