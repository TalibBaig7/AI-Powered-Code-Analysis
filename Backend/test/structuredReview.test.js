const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createStructuredParser, validateFinding, resolveLocation, LIMITS } = require('../src/services/structuredReview');
const { setEnv, geminiApp, startFakeGemini, parseSse } = require('./helpers');

const CODE = [
  'function avg(xs) {', //            1
  '  let total = 0;', //              2
  '  for (let i = 0; i <= xs.length; i++) {', // 3
  '    total += xs[i];', //           4
  '  }', //                           5
  '  return total / xs.length;', //   6
  '}', //                             7
].join('\n');

const finding = (over = {}) => ({
  id: 'F1',
  severity: 'high',
  category: 'bug',
  startLine: 3,
  endLine: 3,
  evidence: 'for (let i = 0; i <= xs.length; i++) {',
  title: 'Off-by-one loop bound',
  explanation: 'The loop reads xs[xs.length], which is undefined.',
  suggestion: 'Use i < xs.length.',
  fixedCode: '  for (let i = 0; i < xs.length; i++) {',
  ...over,
});

const RESPONSE = {
  summary: 'The function averages numbers but has an off-by-one bug.',
  findings: [
    finding(),
    finding({ id: 'F2', severity: 'medium', category: 'error-handling', startLine: 6, endLine: 6, evidence: 'return total / xs.length;', title: 'Empty array returns NaN', fixedCode: null }),
  ],
  markdown: '## 🐛 Bugs Found\nSee **F1** and F2.\n\n```js\nconst é = "😀" + \'\\\\\';\n```\n\n## ✅ Fixes\nUse i < xs.length.\n\n## 🧪 Suggested Tests\navg([]) and avg([1]).\n',
};

/** Feeds `text` in pieces of `size` characters and collects the results. */
function run(text, size, code = CODE) {
  const parser = createStructuredParser({ code });
  const events = [];
  for (let i = 0; i < text.length; i += size) events.push(...parser.feed(text.slice(i, i + size)));
  const result = parser.finish();
  return {
    result,
    summary: events.filter((e) => e.type === 'summary').map((e) => e.text),
    findings: events.filter((e) => e.type === 'finding').map((e) => e.finding),
    markdown: events.filter((e) => e.type === 'markdown').map((e) => e.text).join(''),
    order: events.map((e) => e.type).filter((t, i, a) => t !== a[i - 1]),
  };
}

describe('incremental structured parser', () => {
  test('produces the same result for every chunk size, including 1 character', () => {
    const text = JSON.stringify(RESPONSE, null, 2);
    for (const size of [1, 2, 3, 7, 64, text.length]) {
      const out = run(text, size);
      assert.equal(out.result.status, 'complete', `size ${size}`);
      assert.deepEqual(out.summary, [RESPONSE.summary]);
      assert.equal(out.markdown, RESPONSE.markdown, `size ${size}`);
      assert.deepEqual(out.findings.map((f) => f.id), ['F1', 'F2']);
      assert.deepEqual(out.order, ['summary', 'finding', 'markdown']);
    }
  });

  test('streams markdown progressively rather than all at the end', () => {
    const text = JSON.stringify(RESPONSE);
    const parser = createStructuredParser({ code: CODE });
    const mdStart = text.indexOf('"markdown"');
    const first = parser.feed(text.slice(0, mdStart + 30));
    assert.ok(first.some((e) => e.type === 'markdown' && e.text.length > 0), 'markdown emitted before the JSON is complete');
  });

  test('decodes JSON escapes split across chunks (\\n, \\", \\\\, \\u00e9, surrogate pairs)', () => {
    const md = 'line1\nquote " backslash \\ é 😀 tab\t';
    const text = JSON.stringify({ summary: 's', findings: [], markdown: md }).replace('é', '\\u00e9').replace('😀', '\\ud83d\\ude00');
    for (const size of [1, 2, 5]) assert.equal(run(text, size).markdown, md);
  });

  test('truncated mid-finding: keeps only complete findings, never parses the partial one', () => {
    const text = JSON.stringify(RESPONSE);
    const cut = text.indexOf('"F2"') + 10;
    const out = run(text.slice(0, cut), 5);
    assert.equal(out.result.status, 'partial');
    assert.deepEqual(out.findings.map((f) => f.id), ['F1']);
    assert.equal(out.markdown, '');
    assert.equal(out.result.hasReport, false);
  });

  test('truncated mid-markdown: findings complete, markdown partial', () => {
    const text = JSON.stringify(RESPONSE);
    const out = run(text.slice(0, text.length - 20), 9);
    assert.equal(out.result.status, 'partial');
    assert.equal(out.findings.length, 2);
    assert.ok(RESPONSE.markdown.startsWith(out.markdown) && out.markdown.length > 0);
  });

  test('malformed JSON stops parsing; output before the error is kept', () => {
    const text = '{"summary":"ok","findings":[' + JSON.stringify(finding()) + ',], "markdown": "x"}';
    const out = run(text, 4);
    assert.equal(out.result.status, 'invalid');
    assert.equal(out.findings.length, 1);
    assert.equal(out.markdown, '');
  });

  test('a finding that is balanced but not valid JSON is rejected, not crashed on', () => {
    const text = '{"summary":"s","findings":[{"id": }, ' + JSON.stringify(finding({ id: 'F2' })) + '],"markdown":"m"}';
    const out = run(text, 3);
    assert.equal(out.result.rejected, 1);
    assert.deepEqual(out.findings.map((f) => f.id), ['F2']);
    assert.equal(out.result.status, 'invalid'); // whole document isn't valid JSON
  });

  test('non-object findings entries make the response invalid', () => {
    assert.equal(run('{"summary":"s","findings":["oops"],"markdown":"m"}', 3).result.status, 'invalid');
  });

  test('plain-text (non-JSON) output is passed through as the report', () => {
    const text = '## Review\nNo JSON here {not: json}';
    const out = run(text, 4);
    assert.equal(out.result.status, 'unstructured');
    assert.equal(out.markdown, text);
    assert.equal(out.findings.length, 0);
  });

  test('handles any key order and skips unknown keys of every type', () => {
    const text = '{"extra":{"a":[1,{"b":"}"}]},"n":12.5,"t":true,"z":null,"s":"x\\"}","markdown":"M","findings":[],"summary":"S"}';
    for (const size of [1, 3, 100]) {
      const out = run(text, size);
      assert.equal(out.result.status, 'complete', `size ${size}`);
      assert.equal(out.markdown, 'M');
      assert.deepEqual(out.summary, ['S']);
    }
  });

  test(`caps findings at ${LIMITS.findings}`, () => {
    const many = Array.from({ length: LIMITS.findings + 5 }, (_, i) => finding({ id: `F${i + 1}`, startLine: null, evidence: null }));
    const out = run(JSON.stringify({ summary: 's', findings: many, markdown: 'm' }), 500);
    assert.equal(out.findings.length, LIMITS.findings);
    assert.equal(out.result.rejected, 5);
  });

  test('an oversized single finding aborts parsing instead of buffering without limit', () => {
    const huge = finding({ explanation: 'x'.repeat(LIMITS.findingJson + 10) });
    const out = run(JSON.stringify({ summary: 's', findings: [huge], markdown: 'm' }), 1000);
    assert.equal(out.result.status, 'invalid');
    assert.equal(out.findings.length, 0);
  });
});

describe('finding validation', () => {
  const lines = CODE.split('\n');
  const check = (raw) => validateFinding(raw, { lines, usedIds: new Set() });

  test('a valid finding is normalised and its location verified by evidence', () => {
    const { finding: f } = check(finding({ severity: 'HIGH', category: 'Bug' }));
    assert.equal(f.severity, 'high');
    assert.equal(f.category, 'bug');
    assert.deepEqual(f.location, { startLine: 3, endLine: 3, verified: true });
  });

  for (const severity of ['severe', '', null, 3, 'info']) {
    test(`invalid severity ${JSON.stringify(severity)} is rejected`, () => {
      assert.match(check(finding({ severity })).error, /invalid severity/);
    });
  }

  test('missing title or explanation is rejected', () => {
    assert.ok(check(finding({ title: '  ' })).error);
    assert.ok(check(finding({ explanation: undefined })).error);
    assert.ok(check(null).error);
    assert.ok(check([1]).error);
  });

  test('unknown categories become "other"', () => {
    assert.equal(check(finding({ category: 'vibes' })).finding.category, 'other');
  });

  test('invalid or duplicate ids are replaced with the next free id', () => {
    const usedIds = new Set();
    const a = validateFinding(finding({ id: 'F1' }), { lines, usedIds }).finding;
    const b = validateFinding(finding({ id: 'F1' }), { lines, usedIds }).finding;
    const c = validateFinding(finding({ id: '<script>' }), { lines, usedIds }).finding;
    assert.deepEqual([a.id, b.id, c.id], ['F1', 'F2', 'F3']);
  });

  test('over-long text is truncated to the limits', () => {
    const f = check(finding({ title: 't'.repeat(500), fixedCode: 'c'.repeat(LIMITS.fixedCode + 100) })).finding;
    assert.equal(f.title.length, LIMITS.title);
    assert.equal(f.fixedCode.length, LIMITS.fixedCode);
  });

  test('empty fixedCode becomes null', () => {
    assert.equal(check(finding({ fixedCode: '   ' })).finding.fixedCode, null);
  });
});

describe('line validation (no fabricated locations)', () => {
  const lines = CODE.split('\n');
  const loc = (over) => resolveLocation(finding(over), lines);

  test('out-of-range, reversed, zero and non-integer lines become null', () => {
    assert.equal(loc({ startLine: 99, endLine: 99 }), null);
    assert.equal(loc({ startLine: 5, endLine: 2, evidence: null }), null);
    assert.equal(loc({ startLine: 0, endLine: 1 }), null);
    assert.equal(loc({ startLine: 2.5, endLine: 3 }), null);
    assert.equal(loc({ startLine: '3', endLine: '3' }), null);
    assert.equal(loc({ startLine: 3, endLine: 8, evidence: null }), null);
  });

  test('null startLine means no location, even if endLine is set', () => {
    assert.equal(loc({ startLine: null, endLine: 3 }), null);
  });

  test('missing endLine defaults to startLine', () => {
    assert.deepEqual(loc({ endLine: null }), { startLine: 3, endLine: 3, verified: true });
  });

  test('without evidence, in-range lines are kept but marked unverified', () => {
    assert.deepEqual(loc({ evidence: null, startLine: 2, endLine: 4 }), { startLine: 2, endLine: 4, verified: false });
  });

  test('evidence one line off is corrected only when it matches a unique nearby line', () => {
    assert.deepEqual(loc({ startLine: 4, endLine: 4 }), { startLine: 3, endLine: 3, verified: true });
  });

  test('evidence that matches nothing (or several lines) drops the location', () => {
    assert.equal(loc({ evidence: 'console.log("not in the code")' }), null);
    assert.equal(resolveLocation({ startLine: 2, endLine: 2, evidence: '}' }, ['a', 'x', 'b', '}', '}']), null);
  });

  test('CRLF code is split into the same lines Monaco shows', () => {
    const out = run(JSON.stringify({ summary: 's', findings: [finding({ startLine: 2, endLine: 2, evidence: 'let total = 0;' })], markdown: '' }), 50, CODE.replace(/\n/g, '\r\n'));
    assert.deepEqual(out.findings[0].location, { startLine: 2, endLine: 2, verified: true });
  });
});

describe('end to end (real SDK, fake Gemini)', () => {
  let gemini;
  before(async () => { gemini = await startFakeGemini(); });
  after(() => gemini.close());
  beforeEach(() => {
    setEnv({ MAX_CODE_CHARS: '20000' });
    gemini.requests.length = 0;
  });

  /** Streams a JSON response as Gemini SSE chunks of `size` characters. */
  const streamJson = (text, { size = 40, finishReason } = {}) => (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const parts = text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) || [];
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      const candidate = { content: { role: 'model', parts: [{ text: part }] }, index: 0, ...(last && finishReason ? { finishReason } : {}) };
      res.write(`data: ${JSON.stringify({ candidates: [candidate] })}\r\n\r\n`);
    });
    res.end();
  };

  const sse = (app, body = { code: CODE, mode: 'bugs', language: 'javascript' }) =>
    request(app).post('/api/ai/get-review').set('Accept', 'text/event-stream').send(body);

  test('requests JSON output with the review schema', async () => {
    gemini.handler = streamJson(JSON.stringify(RESPONSE));
    await sse(geminiApp(gemini));
    const config = gemini.requests[0].body.generationConfig;
    assert.equal(config.responseMimeType, 'application/json');
    assert.deepEqual(config.responseSchema.required, ['summary', 'findings', 'markdown']);
    assert.deepEqual(config.responseSchema.properties.findings.items.properties.severity.enum, ['critical', 'high', 'medium', 'low', 'informational']);
  });

  test('SSE: summary, then each finding, then the report, then done', async () => {
    gemini.handler = streamJson(JSON.stringify(RESPONSE), { size: 17 });
    const res = await sse(geminiApp(gemini));
    const events = parseSse(res.text);
    const kinds = events.map((e) => e.event).filter((t, i, a) => t !== a[i - 1]);
    assert.deepEqual(kinds, ['summary', 'finding', 'chunk', 'done']);
    assert.equal(events.filter((e) => e.event === 'finding').length, 2);
    assert.equal(events.filter((e) => e.event === 'chunk').map((e) => e.data.text).join(''), RESPONSE.markdown);
    assert.deepEqual(events.at(-1).data, { truncated: false, structured: { status: 'complete', findings: 2, rejected: 0, missingSections: 0 } });
    const f1 = events.find((e) => e.event === 'finding').data.finding;
    assert.deepEqual(f1.location, { startLine: 3, endLine: 3, verified: true });
    assert.equal(f1.evidence, undefined, 'evidence is used for validation only');
  });

  test('JSON mode returns the same structured data', async () => {
    gemini.handler = streamJson(JSON.stringify(RESPONSE));
    const res = await request(geminiApp(gemini)).post('/api/ai/get-review').send({ code: CODE, mode: 'bugs' });
    assert.equal(res.body.summary, RESPONSE.summary);
    assert.equal(res.body.findings.length, 2);
    assert.equal(res.body.response, RESPONSE.markdown);
    assert.equal(res.body.structured.status, 'complete');
  });

  test('token-limit truncation mid-finding: partial status, truncated flag, complete findings only', async () => {
    const text = JSON.stringify(RESPONSE);
    gemini.handler = streamJson(text.slice(0, text.indexOf('"F2"') + 20), { finishReason: 'MAX_TOKENS' });
    const res = await sse(geminiApp(gemini));
    const events = parseSse(res.text);
    assert.equal(events.filter((e) => e.event === 'finding').length, 1);
    assert.deepEqual(events.at(-1).data, { truncated: true, structured: { status: 'partial', findings: 1, rejected: 0, missingSections: 0 } });
  });

  test('invalid findings are dropped and counted; their text never reaches the client', async () => {
    const bad = {
      summary: 's',
      findings: [finding({ severity: 'apocalyptic', title: 'SHOULD_NOT_APPEAR' }), finding({ id: 'F2', startLine: 400, endLine: 401 })],
      markdown: 'm',
    };
    gemini.handler = streamJson(JSON.stringify(bad));
    const res = await sse(geminiApp(gemini));
    assert.doesNotMatch(res.text, /SHOULD_NOT_APPEAR|apocalyptic/);
    const events = parseSse(res.text);
    const findings = events.filter((e) => e.event === 'finding');
    assert.equal(findings.length, 1);
    assert.equal(findings[0].data.finding.location, null, 'out-of-range lines are dropped, not clamped');
    assert.deepEqual(events.at(-1).data.structured, { status: 'complete', findings: 1, rejected: 1, missingSections: 3 });
  });

  test('malformed model JSON ends with status "invalid" (not an error)', async () => {
    gemini.handler = streamJson('{"summary":"s","findings":[},"markdown":"m"}');
    const res = await sse(geminiApp(gemini));
    const events = parseSse(res.text);
    assert.equal(events.at(-1).event, 'done');
    assert.equal(events.at(-1).data.structured.status, 'invalid');
  });

  test('the prompt numbers each line of the submitted code', async () => {
    gemini.handler = streamJson(JSON.stringify(RESPONSE));
    await sse(geminiApp(gemini));
    const prompt = gemini.requests[0].body.contents[0].parts[0].text;
    assert.match(prompt, /^3 \| {3}for \(let i = 0; i <= xs\.length; i\+\+\) \{$/m);
  });
});

describe('fuzzing: malformed output can never bypass validation', () => {
  const { SEVERITIES, CATEGORIES } = require('../src/services/structuredReview');
  const lineCount = CODE.split('\n').length;
  const ALLOWED_KEYS = ['id', 'severity', 'category', 'location', 'title', 'explanation', 'suggestion', 'fixedCode'].sort();

  // Small deterministic PRNG so failures are reproducible.
  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }

  function assertSafe(f) {
    assert.deepEqual(Object.keys(f).sort(), ALLOWED_KEYS, 'no unexpected fields (e.g. evidence, injected keys)');
    assert.match(f.id, /^F[1-9]\d{0,2}$/);
    assert.ok(SEVERITIES.includes(f.severity));
    assert.ok(CATEGORIES.includes(f.category));
    assert.ok(typeof f.title === 'string' && f.title.length > 0 && f.title.length <= LIMITS.title);
    assert.ok(typeof f.explanation === 'string' && f.explanation.length > 0 && f.explanation.length <= LIMITS.explanation);
    assert.ok(f.suggestion === null || (typeof f.suggestion === 'string' && f.suggestion.length <= LIMITS.suggestion));
    assert.ok(f.fixedCode === null || (typeof f.fixedCode === 'string' && f.fixedCode.length <= LIMITS.fixedCode));
    if (f.location !== null) {
      const { startLine, endLine, verified } = f.location;
      assert.ok(Number.isInteger(startLine) && Number.isInteger(endLine));
      assert.ok(startLine >= 1 && endLine >= startLine && endLine <= lineCount, 'location within the reviewed code');
      assert.equal(typeof verified, 'boolean');
    }
  }

  const hostile = [
    finding({ severity: 'CRITICAL ', startLine: -1 }),
    finding({ id: 'F1', severity: 'high', startLine: 1e9, endLine: 1e9 + 1 }),
    finding({ category: 'security', title: 7, explanation: ['x'] }),
    finding({ severity: { toString: 'critical' } }),
    finding({ __proto__: { severity: 'critical' }, extra: '<script>', startLine: 2, endLine: 1 }),
    finding({ fixedCode: 123, suggestion: false, evidence: 42, startLine: 3.000001 }),
    finding({ id: 'F999999', title: 'x'.repeat(5000), explanation: '\u0000‮' }),
  ];

  test('thousands of truncated, corrupted and re-chunked responses', () => {
    const base = JSON.stringify({ summary: 's', findings: [...RESPONSE.findings, ...hostile], markdown: RESPONSE.markdown });
    const rand = rng(12345);
    const statuses = new Set();
    let emitted = 0;
    for (let iter = 0; iter < 3000; iter += 1) {
      let text = base;
      const op = iter % 4;
      if (op === 0) text = text.slice(0, Math.floor(rand() * text.length)); // truncation
      if (op === 1) {
        const i = Math.floor(rand() * text.length); // single-character corruption
        text = text.slice(0, i) + '{}[]",:\\x0'[Math.floor(rand() * 10)] + text.slice(i + 1);
      }
      if (op === 2) {
        const i = Math.floor(rand() * text.length); // deletion
        text = text.slice(0, i) + text.slice(i + 1 + Math.floor(rand() * 20));
      }
      // op 3: unmodified, only random chunking
      const parser = createStructuredParser({ code: CODE });
      let pos = 0;
      while (pos < text.length) {
        const size = 1 + Math.floor(rand() * 64);
        for (const e of parser.feed(text.slice(pos, pos + size))) {
          if (e.type === 'finding') {
            assertSafe(e.finding);
            emitted += 1;
          }
          if (e.type === 'summary') assert.ok(typeof e.text === 'string' && e.text.length <= LIMITS.summary);
          if (e.type === 'markdown') assert.equal(typeof e.text, 'string');
        }
        pos += size;
      }
      const result = parser.finish();
      statuses.add(result.status);
      assert.ok(['complete', 'partial', 'invalid', 'unstructured'].includes(result.status));
      assert.ok(result.findings <= LIMITS.findings);
    }
    assert.ok(emitted > 0);
    // The corpus exercised every parser outcome.
    for (const s of ['complete', 'partial', 'invalid']) assert.ok(statuses.has(s), `status ${s} covered`);
  });

  test('hostile findings in a well-formed response are rejected or sanitised', () => {
    const text = JSON.stringify({ summary: 's', findings: hostile, markdown: 'm' });
    const out = run(text, 13);
    for (const f of out.findings) assertSafe(f);
    assert.equal(out.result.status, 'complete');
    assert.equal(out.findings.length + out.result.rejected, hostile.length);
  });
});

describe('missing report sections safeguard', () => {
  const { missingSectionsAppendix, MISSING_SECTION_NOTE } = require('../src/services/structuredReview');
  const { sectionHeadersFor } = require('../src/reviewOptions');
  const GENERAL = sectionHeadersFor('general');

  test('complete report: nothing is added', () => {
    const md = GENERAL.map((h) => `${h}\ntext`).join('\n\n');
    assert.deepEqual(missingSectionsAppendix(md, GENERAL), { missing: [], text: '' });
  });

  test('missing sections are appended in order, each with the labelled note and no analysis', () => {
    const { missing, text } = missingSectionsAppendix('## 🔍 Code Analysis\nIt fetches users.', GENERAL);
    assert.deepEqual(missing, GENERAL.slice(1));
    assert.equal(text, `\n\n${GENERAL.slice(1).map((h) => `${h}\n\n${MISSING_SECTION_NOTE}\n`).join('\n')}`);
    assert.equal(MISSING_SECTION_NOTE, "_The AI didn't write this section — see the Findings tab._");
  });

  test('no duplicates: headings match regardless of level, emoji, numbering or case', () => {
    const md = '### Code analysis\nx\n## 2. ISSUES & VULNERABILITIES\nx\n# 🛠️ Suggested improvements\nx\n## Verdict\nok';
    assert.deepEqual(missingSectionsAppendix(md, GENERAL).missing, []);
  });

  test('headings inside code blocks do not count', () => {
    const md = '## 🔍 Code Analysis\n```md\n## 💡 Verdict\n```\n## 🐛 Issues & Vulnerabilities\n## 🛠 Suggested Improvements';
    assert.deepEqual(missingSectionsAppendix(md, GENERAL).missing, ['## 💡 Verdict']);
  });

  test('an empty report gets every section, with no leading blank lines', () => {
    const { missing, text } = missingSectionsAppendix('', GENERAL);
    assert.equal(missing.length, 4);
    assert.ok(text.startsWith('## 🔍 Code Analysis'));
  });

  describe('through the API (real SDK, fake Gemini)', () => {
    let gemini;
    before(async () => { gemini = await startFakeGemini(); });
    after(() => gemini.close());
    beforeEach(() => setEnv({ MAX_CODE_CHARS: '20000' }));

    const respond = (body, finishReason) => (req, res) => {
      res.writeHead(200);
      const candidate = { content: { role: 'model', parts: [{ text: body }] }, index: 0, ...(finishReason ? { finishReason } : {}) };
      res.end(`data: ${JSON.stringify({ candidates: [candidate] })}\r\n\r\n`);
    };
    const sse = () => request(geminiApp(gemini)).post('/api/ai/get-review').set('Accept', 'text/event-stream').send({ code: CODE, mode: 'general' });
    const reportOf = (events) => events.filter((e) => e.event === 'chunk').map((e) => e.data.text).join('');
    const shortReport = JSON.stringify({ summary: 's', findings: [finding()], markdown: '## 🔍 Code Analysis\nAverages numbers.' });

    test('SSE: missing sections arrive as a final chunk before done, and are counted', async () => {
      gemini.handler = respond(shortReport);
      const events = parseSse((await sse()).text);
      const report = reportOf(events);
      for (const h of GENERAL) assert.equal(report.split(h).length - 1, 1, `${h} exactly once`);
      assert.equal(report.split(MISSING_SECTION_NOTE).length - 1, 3);
      assert.equal(events.at(-2).event, 'chunk');
      assert.deepEqual(events.at(-1).data, { truncated: false, structured: { status: 'complete', findings: 1, rejected: 0, missingSections: 3 } });
      assert.equal(events.filter((e) => e.event === 'finding').length, 1, 'findings unchanged');
    });

    test('JSON mode applies the same safeguard', async () => {
      gemini.handler = respond(shortReport);
      const res = await request(geminiApp(gemini)).post('/api/ai/get-review').send({ code: CODE, mode: 'general' });
      assert.equal(res.body.structured.missingSections, 3);
      assert.ok(res.body.response.endsWith(`## 💡 Verdict\n\n${MISSING_SECTION_NOTE}\n`));
    });

    test('a complete report is passed through unchanged', async () => {
      const md = GENERAL.map((h) => `${h}\nok`).join('\n\n');
      gemini.handler = respond(JSON.stringify({ summary: 's', findings: [], markdown: md }));
      const events = parseSse((await sse()).text);
      assert.equal(reportOf(events), md);
      assert.equal(events.at(-1).data.structured.missingSections, 0);
    });

    test('partial (cut-off) responses are not padded, so they still look incomplete', async () => {
      gemini.handler = respond(shortReport.slice(0, -12), 'MAX_TOKENS');
      const events = parseSse((await sse()).text);
      assert.ok(!reportOf(events).includes(MISSING_SECTION_NOTE));
      assert.deepEqual(events.at(-1).data, { truncated: true, structured: { status: 'partial', findings: 1, rejected: 0, missingSections: 0 } });
    });

    test('a complete JSON response that still hit the token limit is not padded', async () => {
      gemini.handler = respond(shortReport, 'MAX_TOKENS');
      const events = parseSse((await sse()).text);
      assert.ok(!reportOf(events).includes(MISSING_SECTION_NOTE));
      assert.equal(events.at(-1).data.truncated, true);
    });

    test('malformed (invalid) responses are not padded', async () => {
      gemini.handler = respond('{"summary":"s","findings":[},"markdown":"## 🔍 Code Analysis"}');
      const events = parseSse((await sse()).text);
      assert.ok(!reportOf(events).includes(MISSING_SECTION_NOTE));
      assert.equal(events.at(-1).data.structured.status, 'invalid');
    });

    test('stream failures end with an error event and no padding', async () => {
      gemini.handler = (req, res) => {
        res.writeHead(200);
        res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: shortReport.slice(0, 60) }] }, index: 0 }] })}\r\n\r\n`);
        setTimeout(() => res.socket.destroy(), 30); // fail mid-stream, after the response has started
      };
      const original = console.error;
      console.error = () => {};
      let events;
      try { events = parseSse((await sse()).text); } finally { console.error = original; }
      assert.equal(events.at(-1).event, 'error');
      assert.ok(!reportOf(events).includes(MISSING_SECTION_NOTE));
    });
  });
});
