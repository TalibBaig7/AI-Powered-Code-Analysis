/**
 * Structured review output: the Gemini response schema, an incremental parser
 * for the streamed JSON, and server-side validation of every finding.
 *
 * One streamed request returns `{ summary, findings[], markdown }` (in that
 * property order). The parser:
 *   - emits each finding only once its JSON object is complete, then validates it;
 *   - streams the contents of the `markdown` string as it is decoded, so the
 *     report still renders progressively;
 *   - never treats incomplete JSON as complete. A truncated or malformed
 *     response keeps only what was fully received and validated.
 */
const { SchemaType } = require('@google/generative-ai');

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'informational'];
const CATEGORIES = [
  'bug', 'security', 'performance', 'error-handling', 'maintainability',
  'readability', 'best-practice', 'documentation', 'other',
];

const LIMITS = {
  findings: 50,
  summary: 1000,
  title: 200,
  explanation: 2000,
  suggestion: 2000,
  fixedCode: 8000,
  evidence: 500,
  findingJson: 20000, // raw JSON size of a single finding object
};

const RESPONSE_SCHEMA = {
  type: SchemaType.OBJECT,
  properties: {
    summary: { type: SchemaType.STRING, description: 'Two or three sentence overview of the review.' },
    findings: {
      type: SchemaType.ARRAY,
      description: 'Specific issues found in the code. Empty if there are none.',
      items: {
        type: SchemaType.OBJECT,
        properties: {
          id: { type: SchemaType.STRING, description: 'Sequential id: F1, F2, ...' },
          severity: { type: SchemaType.STRING, format: 'enum', enum: SEVERITIES },
          category: { type: SchemaType.STRING, format: 'enum', enum: CATEGORIES },
          startLine: { type: SchemaType.INTEGER, nullable: true, description: 'First line (from the numbered listing), or null if unsure.' },
          endLine: { type: SchemaType.INTEGER, nullable: true, description: 'Last line, or null if unsure.' },
          evidence: { type: SchemaType.STRING, nullable: true, description: 'Exact code copied from startLine (without the line number prefix).' },
          title: { type: SchemaType.STRING },
          explanation: { type: SchemaType.STRING },
          suggestion: { type: SchemaType.STRING, description: 'How to fix it, in prose.' },
          fixedCode: { type: SchemaType.STRING, nullable: true, description: 'Corrected code for the affected lines, or null.' },
        },
        required: ['id', 'severity', 'category', 'title', 'explanation', 'suggestion'],
        propertyOrdering: ['id', 'severity', 'category', 'startLine', 'endLine', 'evidence', 'title', 'explanation', 'suggestion', 'fixedCode'],
      },
    },
    markdown: { type: SchemaType.STRING, description: 'The full review report in Markdown.' },
  },
  required: ['summary', 'findings', 'markdown'],
  propertyOrdering: ['summary', 'findings', 'markdown'],
};

/**
 * The schema for one review mode: the `markdown` description lists that mode's
 * required section headers (schema descriptions are followed more reliably
 * than prose instructions alone).
 */
function responseSchemaFor(sectionHeaders = []) {
  if (!sectionHeaders.length) return RESPONSE_SCHEMA;
  return {
    ...RESPONSE_SCHEMA,
    properties: {
      ...RESPONSE_SCHEMA.properties,
      markdown: {
        type: SchemaType.STRING,
        description: `The full review report in Markdown. It must contain all ${sectionHeaders.length} of these section headers, in this order: ${sectionHeaders.join(' / ')}.`,
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const splitLines = (code) => code.split(/\r\n|\r|\n/);
const normalise = (s) => s.replace(/\s+/g, ' ').trim();

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Checks the claimed line range against the reviewed code. Line numbers are
 * only kept when they are in range; `evidence` (code quoted by the model)
 * confirms them, or corrects a small offset when it matches exactly one
 * nearby line. Nothing is guessed: if lines can't be trusted they become null.
 */
function resolveLocation(raw, lines) {
  const total = lines.length;
  const start = Number.isInteger(raw.startLine) ? raw.startLine : null;
  let end = Number.isInteger(raw.endLine) ? raw.endLine : null;
  if (start === null) return null;
  if (end === null) end = start;
  if (start < 1 || end < start || end > total) return null;

  const evidence = typeof raw.evidence === 'string' ? normalise(raw.evidence.split(/\r?\n/)[0] || '') : '';
  if (!evidence) return { startLine: start, endLine: end, verified: false };

  const matches = (lineNo) => normalise(lines[lineNo - 1] || '').includes(evidence);
  for (let n = start; n <= end; n += 1) if (matches(n)) return { startLine: start, endLine: end, verified: true };

  // Small off-by-N from the model: accept only a unique match within ±3 lines.
  const nearby = [];
  for (let n = Math.max(1, start - 3); n <= Math.min(total, end + 3); n += 1) if (matches(n)) nearby.push(n);
  if (nearby.length === 1) {
    const shift = nearby[0] - start;
    const shiftedEnd = Math.min(total, end + shift);
    return { startLine: nearby[0], endLine: Math.max(nearby[0], shiftedEnd), verified: true };
  }
  return null; // evidence doesn't match the code: don't trust these line numbers
}

/**
 * Validates one raw finding. Returns `{ finding }` or `{ error }`.
 * Unknown categories become 'other'; an invalid severity or missing required
 * text rejects the finding.
 */
function validateFinding(raw, { lines, usedIds }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'not an object' };

  const severity = typeof raw.severity === 'string' ? raw.severity.trim().toLowerCase() : '';
  if (!SEVERITIES.includes(severity)) {
    // Never String() untrusted JSON: {"toString": "x"} would throw.
    const shown = typeof raw.severity === 'string' ? raw.severity.slice(0, 20) : typeof raw.severity;
    return { error: `invalid severity "${shown}"` };
  }

  const title = cleanText(raw.title, LIMITS.title);
  const explanation = cleanText(raw.explanation, LIMITS.explanation);
  if (!title || !explanation) return { error: 'missing title or explanation' };

  const categoryRaw = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
  const category = CATEGORIES.includes(categoryRaw) ? categoryRaw : 'other';

  let id = typeof raw.id === 'string' ? raw.id.trim().toUpperCase() : '';
  if (!/^F[1-9]\d{0,2}$/.test(id) || usedIds.has(id)) {
    let n = usedIds.size + 1;
    while (usedIds.has(`F${n}`)) n += 1;
    id = `F${n}`;
  }
  usedIds.add(id);

  const fixedCode = typeof raw.fixedCode === 'string' && raw.fixedCode.trim()
    ? raw.fixedCode.replace(/\s+$/, '').slice(0, LIMITS.fixedCode)
    : null;

  return {
    finding: {
      id,
      severity,
      category,
      location: resolveLocation(raw, lines),
      title,
      explanation,
      suggestion: cleanText(raw.suggestion, LIMITS.suggestion),
      fixedCode,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Incremental JSON parsing                                            */
/* ------------------------------------------------------------------ */

const WS = new Set([' ', '\t', '\n', '\r']);
const SIMPLE_ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/**
 * Streaming parser for `{ summary, findings: [...], markdown }`.
 *
 * feed(text) returns events: { type: 'summary', text } | { type: 'finding', finding }
 * | { type: 'markdown', text } (a delta). finish() returns the final status.
 *
 * If the output isn't a JSON object at all (e.g. a model without structured
 * output support), everything is passed through as Markdown.
 */
function createStructuredParser({ code }) {
  const lines = splitLines(code);
  const usedIds = new Set();
  let raw = '';

  let mode = 'start'; // start | object | fallback | done | invalid
  // Inside the root object
  let expect = 'key'; // key | colon | value | comma
  let key = null;
  // String reading (keys and top-level string values)
  let str = null; // { target: 'key'|'summary'|'markdown'|'skip', escape: false, unicode: null, value: '' }
  // findings array
  let inFindings = false;
  let item = null; // { depth, inString, escape, text }
  let arrayExpect = 'value'; // value | comma
  // generic value skipping
  let skip = null; // { depth, inString, escape, started }

  const stats = { received: 0, accepted: 0, rejected: 0, rejections: [] };
  let summary = null;
  let markdownSeen = false;

  function fail(events) {
    mode = 'invalid';
    return events;
  }

  function finishFinding(events) {
    stats.received += 1;
    if (stats.accepted >= LIMITS.findings) {
      stats.rejected += 1;
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(item.text);
    } catch {
      stats.rejected += 1;
      stats.rejections.push('malformed JSON');
      return;
    }
    const { finding, error } = validateFinding(parsed, { lines, usedIds });
    if (finding) {
      stats.accepted += 1;
      events.push({ type: 'finding', finding });
    } else {
      stats.rejected += 1;
      if (stats.rejections.length < 10) stats.rejections.push(error);
    }
  }

  function feed(text) {
    raw += text;
    const events = [];
    let markdownDelta = '';
    const flushMarkdown = () => {
      if (markdownDelta) {
        events.push({ type: 'markdown', text: markdownDelta });
        markdownDelta = '';
      }
    };

    if (mode === 'fallback') {
      events.push({ type: 'markdown', text });
      return events;
    }

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (mode === 'done' || mode === 'invalid') break;

      if (mode === 'start') {
        if (WS.has(ch)) continue;
        if (ch === '{') {
          mode = 'object';
          continue;
        }
        // Not JSON: treat the whole response as a Markdown report.
        mode = 'fallback';
        events.push({ type: 'markdown', text: raw.slice(raw.length - text.length + i) });
        return events;
      }

      // --- reading a string (key or top-level string value) ---
      if (str) {
        if (str.unicode !== null) {
          str.unicode += ch;
          if (str.unicode.length === 4) {
            if (!/^[0-9a-fA-F]{4}$/.test(str.unicode)) return fail(events);
            const c = String.fromCharCode(parseInt(str.unicode, 16));
            str.unicode = null;
            if (str.target === 'markdown') markdownDelta += c;
            else str.value += c;
          }
          continue;
        }
        if (str.escape) {
          str.escape = false;
          if (ch === 'u') {
            str.unicode = '';
            continue;
          }
          const c = SIMPLE_ESCAPES[ch];
          if (c === undefined) return fail(events);
          if (str.target === 'markdown') markdownDelta += c;
          else str.value += c;
          continue;
        }
        if (ch === '\\') {
          str.escape = true;
          continue;
        }
        if (ch === '"') {
          const done = str;
          str = null;
          if (done.target === 'key') {
            key = done.value;
            expect = 'colon';
          } else {
            if (done.target === 'summary') {
              summary = cleanText(done.value, LIMITS.summary) || '';
              events.push({ type: 'summary', text: summary });
            }
            if (done.target === 'markdown') flushMarkdown();
            expect = 'comma';
          }
          continue;
        }
        if (str.target === 'markdown') markdownDelta += ch;
        else if (str.target !== 'skip') str.value += ch;
        continue;
      }

      // --- inside the findings array ---
      if (inFindings) {
        if (item) {
          item.text += ch;
          if (item.text.length > LIMITS.findingJson) return fail(events);
          if (item.inString) {
            if (item.escape) item.escape = false;
            else if (ch === '\\') item.escape = true;
            else if (ch === '"') item.inString = false;
            continue;
          }
          if (ch === '"') item.inString = true;
          else if (ch === '{' || ch === '[') item.depth += 1;
          else if (ch === '}' || ch === ']') {
            item.depth -= 1;
            if (item.depth === 0) {
              finishFinding(events);
              item = null;
              arrayExpect = 'comma';
            }
          }
          continue;
        }
        if (WS.has(ch)) continue;
        if (ch === ']') {
          // Allowed after an item, or for an empty array; not after a trailing comma.
          if (arrayExpect === 'value' && stats.received > 0) return fail(events);
          inFindings = false;
          expect = 'comma';
          continue;
        }
        if (arrayExpect === 'comma') {
          if (ch === ',') {
            arrayExpect = 'value';
            continue;
          }
          return fail(events);
        }
        if (ch === '{') {
          item = { depth: 1, inString: false, escape: false, text: '{' };
          continue;
        }
        return fail(events); // findings must contain objects
      }

      // --- skipping a value we don't use ---
      if (skip) {
        if (skip.inString) {
          if (skip.escape) skip.escape = false;
          else if (ch === '\\') skip.escape = true;
          else if (ch === '"') {
            skip.inString = false;
            if (skip.depth === 0) {
              skip = null;
              expect = 'comma';
            }
          }
          continue;
        }
        if (ch === '"') {
          skip.inString = true;
          continue;
        }
        if (ch === '{' || ch === '[') {
          skip.depth += 1;
          continue;
        }
        if (ch === '}' || ch === ']') {
          if (skip.depth === 0) {
            // end of a primitive value at the root: re-process this char
            skip = null;
            expect = 'comma';
            i -= 1;
            continue;
          }
          skip.depth -= 1;
          if (skip.depth === 0) {
            skip = null;
            expect = 'comma';
          }
          continue;
        }
        if (skip.depth === 0 && (ch === ',' || WS.has(ch))) {
          skip = null;
          expect = 'comma';
          i -= 1;
        }
        continue;
      }

      // --- root object structure ---
      if (WS.has(ch)) continue;
      if (expect === 'key') {
        if (ch === '"') str = { target: 'key', escape: false, unicode: null, value: '' };
        else if (ch === '}') mode = 'done';
        else return fail(events);
        continue;
      }
      if (expect === 'colon') {
        if (ch !== ':') return fail(events);
        expect = 'value';
        continue;
      }
      if (expect === 'value') {
        if ((key === 'summary' || key === 'markdown') && ch === '"') {
          if (key === 'markdown') markdownSeen = true;
          str = { target: key, escape: false, unicode: null, value: '' };
        } else if (key === 'findings' && ch === '[') {
          inFindings = true;
          arrayExpect = 'value';
        } else if (ch === '"') {
          skip = { depth: 0, inString: true, escape: false };
        } else {
          skip = { depth: ch === '{' || ch === '[' ? 1 : 0, inString: false, escape: false };
        }
        continue;
      }
      if (expect === 'comma') {
        if (ch === ',') expect = 'key';
        else if (ch === '}') mode = 'done';
        else return fail(events);
      }
    }

    flushMarkdown();
    return events;
  }

  /**
   * status:
   *   complete — the whole JSON object was received and is valid JSON
   *   partial  — the response ended early (e.g. output token limit); only
   *              fully received findings were kept
   *   invalid  — the JSON was malformed; output stopped at the first error
   *   unstructured — the model returned plain text (shown as the report)
   */
  function finish() {
    let status;
    if (mode === 'fallback') status = 'unstructured';
    else if (mode === 'invalid') status = 'invalid';
    else if (mode === 'done') {
      try {
        JSON.parse(raw);
        status = 'complete';
      } catch {
        status = 'invalid';
      }
    } else status = mode === 'start' ? 'invalid' : 'partial';

    return {
      status,
      findings: stats.accepted,
      rejected: stats.rejected,
      rejections: stats.rejections,
      hasSummary: summary !== null,
      hasReport: markdownSeen,
    };
  }

  return { feed, finish };
}

/* ------------------------------------------------------------------ */
/* Report completeness safeguard                                       */
/* ------------------------------------------------------------------ */

const MISSING_SECTION_NOTE = "_The AI didn't write this section — see the Findings tab._";

// "## 🐛 Issues & Vulnerabilities" -> "issues vulnerabilities"
const headingKey = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Returns the required section headers the Markdown report doesn't contain, and
 * text that appends each one with a clearly labelled note. No analysis is
 * invented. A section counts as present if any heading (any level, outside
 * code blocks) contains its words, so existing sections are never duplicated.
 */
function missingSectionsAppendix(markdown, requiredHeaders) {
  const withoutCode = (markdown || '').replace(/```[\s\S]*?(```|$)/g, '');
  const present = [...withoutCode.matchAll(/^\s{0,3}#{1,6}\s+(.+)$/gm)].map((m) => headingKey(m[1]));
  const missing = requiredHeaders.filter((header) => {
    const key = headingKey(header.replace(/^#+\s*/, ''));
    return key && !present.some((p) => p.includes(key));
  });
  if (!missing.length) return { missing, text: '' };
  const lead = !markdown ? '' : markdown.endsWith('\n\n') ? '' : markdown.endsWith('\n') ? '\n' : '\n\n';
  return { missing, text: lead + missing.map((h) => `${h}\n\n${MISSING_SECTION_NOTE}\n`).join('\n') };
}

module.exports = {
  MISSING_SECTION_NOTE, missingSectionsAppendix,
  RESPONSE_SCHEMA, responseSchemaFor, SEVERITIES, CATEGORIES, LIMITS,
  createStructuredParser, validateFinding, resolveLocation, splitLines,
};
