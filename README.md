# CodeReview — AI-Powered Code Analysis

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

An AI code review tool built on Google Gemini. Write or paste code in a full code editor, pick a language and a review mode, and get **structured findings highlighted inline in the editor** (severity, category, exact lines, explanation and a suggested fix) plus a full Markdown report, all streamed in a single request.

![Findings highlighted in the editor and listed in the review panel](docs/screenshots/findings.png)

| Hover an issue in the editor | Full report | Mobile |
| --- | --- | --- |
| ![Hovering a highlighted line shows the AI finding](docs/screenshots/editor-hover.png) | ![Markdown report view](docs/screenshots/report.png) | ![Mobile layout with tabs](docs/screenshots/mobile.png) |

**Stack:** React 19 + Vite + Monaco Editor (frontend) · Node.js + Express 5 (backend) · Google Gemini · Vercel (hosting + serverless functions) · Upstash Redis (rate limiting, free tier)

> **Privacy:** submitted code is sent to Google Gemini for analysis. It is not stored on our server. Don't submit confidential code, API keys, passwords or other credentials.

## Features

**Editor**
- Monaco Editor (the editor behind VS Code), lazy-loaded so the page is usable immediately: line numbers, syntax highlighting, auto-indentation, bracket matching and colourisation, code folding, find and replace, multi-cursor, and JSON validation.
- 14 languages: JavaScript, TypeScript, Python, Java, C, C++, C#, Go, Rust, PHP, SQL, HTML, CSS and JSON.
- Line and character counters, plus copy, clear (undoable) and full-screen buttons.
- <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>Enter</kbd> to review, from anywhere on the page.

**Review modes** (instructions are defined on the server; the client only sends a mode id)

| Mode | Focus |
| --- | --- |
| General Code Review | Overall quality, issues and improvements |
| Bug Detection | Logic errors, edge cases and crashes, with fixes and tests |
| Security Review | Vulnerabilities with severity, CWE/OWASP references and remediation |
| Performance Optimization | Complexity, bottlenecks and optimised code |
| Code Explanation | What the code does, step by step |
| Code Refactoring | Cleaner, idiomatic code with the same behaviour |

**Structured findings and inline analysis**
- Each finding has an id, severity (critical / high / medium / low / informational), category, line range, title, explanation, suggested fix and optional corrected code.
- Findings appear in the editor as they arrive: severity-coloured squiggles, gutter bars and overview-ruler marks. Hover a line to read the explanation.
- Click **Go to line** on a finding to jump to and select its lines. On mobile this switches to the Code tab.
- Findings are tied to the exact code snapshot that was reviewed. Editing the code marks them **outdated** and removes them from the editor; restoring the reviewed code brings them back.
- Counts by severity and category, severity filter chips (multi-select), a category filter, expand/collapse, and **Copy fix** buttons.
- Clearly labelled as **AI-generated, unverified suggestions**, separate from Monaco's own JSON validation errors. Fixes are never applied to your code automatically. There's no "quality score".

**Review panel**
- **Findings** and **Report** views. Code Explanation mode opens on the report.
- Streams over Server-Sent Events, with a **Stop** button that cancels the upstream Gemini request.
- Markdown with GitHub tables, syntax-highlighted code blocks and a copy button on each.
- Copy the report, or download summary + findings + report as a `.md` file.
- Clear loading, complete, stopped, failed, "cut off at max length" and "no issues reported" states. Partial reviews and findings are kept and clearly marked as incomplete.

**UX and accessibility**
- Resizable editor and review panels on desktop (drag, or use the arrow keys on the divider). On mobile, accessible tabs.
- Keyboard-accessible tooltips, visible focus rings, a skip link, and labelled controls.
- Screen readers hear short status updates ("Reviewing…", "Review complete"), not every streamed token.
- Honours `prefers-reduced-motion`.
- Optional "Remember my code in this browser" (localStorage, off by default) with **Clear saved data**.

**Security**
- **Quota protection:** per-IP per-minute and per-day limits plus a global daily cap. Counters are shared across serverless instances via Upstash Redis, and every increment is atomic (MULTI/EXEC).
- **Fails closed:** in production, if the rate-limit store is missing or unreachable, the API returns `503` instead of running unprotected.
- **CORS** restricted to approved origins.
- **Input validation:** JSON only, a 256 KB body cap, compressed request bodies refused (no decompression bombs), a character limit, and allow-listed language and mode ids.
- **Validated AI output:** every finding is checked on the server (severity enum, required text, length limits, at most 50 findings). Line numbers are only kept if they're within the submitted code; when the model quotes the code it refers to, the quote must match those lines. Nothing is guessed: an untrustworthy location becomes "No exact location".
- **Prompt-injection resistance:** per-mode system instructions kept on the server, with user code wrapped in random, unguessable delimiters and treated as data.
- **Safe rendering of AI output:** raw HTML is never rendered, `javascript:` links are stripped, images aren't loaded (blocking data exfiltration via image URLs), and code highlighting builds React elements without `innerHTML`.
- **Resource safety:** a timeout on every review, client disconnects abort the Gemini request, a cap on output length, and backpressure for slow clients. Tests check that no timers or connections leak.
- **Safe errors:** consistent JSON errors with accurate status codes. Upstream details are never returned, and logs are sanitised (no code, headers or credentials).

## How a review works

```
Browser                                 Vercel function (Express)                     Gemini
───────                                 ─────────────────────────                     ──────
POST /api/ai/get-review  ───────────▶  CORS → per-IP limits (Redis) → JSON + validation
  { code, language, mode }              → global daily cap → build prompt:
                                          · per-mode system instruction (server-side)
                                          · code numbered line by line, between random delimiters
                                          · responseMimeType: application/json + per-mode responseSchema ─▶ one streamed request
                                                                                          ◀─── JSON text, chunk by chunk
                                        Incremental parser (services/structuredReview.js):
◀── event: summary  { text }              · summary string → sent when complete
◀── event: finding  { finding }           · each findings[] object → sent once its JSON is
                                            complete, then validated (lines checked vs. code)
◀── event: chunk    { text }              · markdown string → decoded and streamed as it arrives
◀── event: done     { truncated,          · final status: complete | partial | invalid | unstructured
                      structured }
```

- **One Gemini request per review.** Gemini's structured output returns `{ summary, findings[], markdown }` in that order, so findings arrive first and appear in the editor while the report is still streaming.
- **Incomplete JSON is never treated as complete.** A finding is parsed only once its object closes. If output is cut off (token limit, Stop, timeout), only fully received and validated findings are kept, and `structured.status` says `partial` or `invalid`.
- If the model replies with plain text instead of JSON, it's shown as the report (`unstructured`) and the findings view says so.
- **Missing report sections.** Gemini sometimes stops the report after its first section, especially for short code. When a *complete, untruncated* response lacks any of the mode's required section headers, the server appends each missing header with the note *"The AI didn't write this section — see the Findings tab."* No analysis is invented, and no extra Gemini request is made. Sections already present (at any heading level, with or without emoji) are never duplicated. Cut-off, malformed, failed or cancelled responses are left alone, so they still show as incomplete. `structured.missingSections` reports how many were added.
- Cancellation, timeouts, backpressure and quota protection work exactly as before. User code is never executed.

## Project structure

```
.
├── api/ai/get-review.js          # Vercel function: exports the Express app (streaming enabled)
├── Backend/
│   ├── server.js                 # Local dev server
│   ├── .env.example
│   ├── src/
│   │   ├── app.js                # createApp(): CORS, routes, error handling
│   │   ├── config.js             # Env-driven configuration
│   │   ├── reviewOptions.js      # Allow-listed languages + per-mode system instructions
│   │   ├── routes/ controllers/  # POST /api/ai/get-review (JSON + SSE, timeout, cancellation)
│   │   ├── middleware/           # cors, rateLimit, validateReview, errorHandler
│   │   ├── services/             # Gemini integration, structured-output schema + incremental parser, error mapping
│   │   └── utils/                # HttpError, sanitising logger
│   └── test/                     # node:test + supertest
├── frontend/
│   └── src/
│       ├── App.jsx               # Layout, shortcuts, announcements
│       ├── api/reviewClient.js   # SSE client
│       ├── config/               # reviewOptions.json (languages/modes; synced with backend by a test)
│       ├── hooks/                # useReviewStream, usePersistence, useCopy, useMediaQuery
│       ├── components/           # EditorPanel, ReviewPanel, MarkdownView, CodeBlock, SplitPane, …
│       │   ├── findings/         # FindingsView (summary, counts, filters) + FindingItem
│       │   └── editor/           # Lazy Monaco wrapper (markers, decorations, reveal) + trimmed Monaco setup
│       └── lib/                  # Prism highlighting → React, findings helpers, download
├── docs/screenshots/             # README images
├── .github/workflows/ci.yml      # Lint, tests, build
└── vercel.json                   # Build output + function maxDuration
```

## Getting started

**Prerequisites:** Node.js 20+ (22+ recommended) and a [Google Gemini API key](https://aistudio.google.com/).

```bash
# 1. Install dependencies
cd Backend && npm install
cd ../frontend && npm install

# 2. Configure environment
cp Backend/.env.example Backend/.env
# then set GOOGLE_GEMINI_KEY in Backend/.env

# 3. Run the backend (http://localhost:3000)
cd Backend && npm run dev

# 4. In another terminal, run the frontend (http://localhost:5173)
cd frontend && npm run dev
```

Locally, rate limits use an in-memory store unless Upstash variables are set.

### Tests and lint

```bash
cd Backend && npm test && npm run lint                    # node:test + supertest
cd frontend && npm test && npm run lint && npm run build  # vitest + Testing Library
```

Neither suite calls a real API or needs secrets. The backend tests run the real Gemini SDK against a local fake Gemini server and use a local fake Upstash. The frontend tests run in jsdom with `fetch` mocked.

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GOOGLE_GEMINI_KEY` | **Yes** | — | Gemini API key |
| `GEMINI_MODEL` | No | `gemini-2.5-flash-lite` | Gemini model id |
| `GEMINI_MAX_OUTPUT_TOKENS` | No | `8192` | Maximum length of each answer (findings + report). Answers that hit it are flagged as truncated, and only complete findings are kept. |
| `AI_TIMEOUT_MS` | No | `45000` | Time budget per review, including streaming. Keep below the function `maxDuration` (60 s). |
| `PORT` | No | `3000` | Local server port |
| `ALLOWED_ORIGINS` | No | — | Extra comma-separated origins allowed to call the API (e.g. a custom domain). Vercel deployment URLs are allowed automatically; `localhost:5173`/`4173` only in development. |
| `MAX_CODE_CHARS` | No | `20000` | Maximum characters of code per review. The frontend shows the same limit (`frontend/src/config/reviewOptions.json`). |
| `RATE_LIMIT_PER_MINUTE` | No | `5` | Reviews per client IP per minute |
| `RATE_LIMIT_PER_DAY` | No | `100` | Reviews per client IP per UTC day |
| `GLOBAL_DAILY_LIMIT` | No | `500` | Reviews per UTC day across all clients. See *Matching your Gemini quota*. |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | **Yes, in production** | — | Upstash Redis REST credentials. `KV_REST_API_URL` / `KV_REST_API_TOKEN` (set by Vercel's Upstash integration) also work. |
| `RATE_LIMIT_ALLOW_MEMORY_FALLBACK` | No | `false` | Not recommended. In production, use the per-instance in-memory limiter instead of returning `503` when Redis is missing or down. |

"Production" means running on Vercel (`VERCEL` is set) or with `NODE_ENV=production`. Never commit `.env` files; only `.env.example` is tracked.

### Recommended production settings

| Variable | Starting value |
| --- | --- |
| `GEMINI_MAX_OUTPUT_TOKENS` | `8192` |
| `AI_TIMEOUT_MS` | `45000` |
| `RATE_LIMIT_PER_MINUTE` | `5` |
| `RATE_LIMIT_PER_DAY` | `20` |
| `GLOBAL_DAILY_LIMIT` | about 80% of your model's real requests-per-day quota (see below) |
| `RATE_LIMIT_ALLOW_MEMORY_FALLBACK` | `false` (or leave unset) |

The code defaults (`RATE_LIMIT_PER_DAY=100`, `GLOBAL_DAILY_LIMIT=500`) are deliberately generous for local development. **Set these explicitly in Vercel.**

### Matching your Gemini quota

Free-tier limits differ by model and project, and Google changes them over time, so look up your own:

1. Open [Google AI Studio](https://aistudio.google.com/) and select the project your API key belongs to.
2. Open the **rate limits / usage** page for your API key (or see the [rate limits documentation](https://ai.google.dev/gemini-api/docs/rate-limits)) and find the row for your `GEMINI_MODEL` (default `gemini-2.5-flash-lite`). Note:
   - **RPD**: requests per day. One review is exactly one request.
   - **RPM**: requests per minute.
   - **TPM**: tokens per minute. A review uses roughly 1,000 prompt tokens plus about a quarter-token per character of code, plus up to `GEMINI_MAX_OUTPUT_TOKENS` of output.
3. Set `GLOBAL_DAILY_LIMIT = floor(RPD × 0.8)`. For example, RPD 20 gives `16`, RPD 1,000 gives `800`. The 20% headroom covers your own testing and retries.
4. Keep `RATE_LIMIT_PER_MINUTE` below RPM, and check that `RPM × (prompt + 8192)` fits within TPM. If TPM is tight, lower `GEMINI_MAX_OUTPUT_TOKENS` (e.g. `4096`).
5. Re-check after changing `GEMINI_MODEL`: each model has its own quota.

If Gemini's own limits are hit anyway, users get `429 AI_RATE_LIMITED` (per-minute, with `Retry-After`) or `503 AI_QUOTA_EXHAUSTED` (daily). Gemini's daily quota resets at **midnight Pacific time**; this app's daily counters reset at **midnight UTC**, which is why the 20% headroom matters.

> During development, the key used for testing ran out of daily quota after roughly 20 reviews in one Pacific-time day. Treat that as a sign that free-tier RPD can be small, and confirm your own number in AI Studio before setting `GLOBAL_DAILY_LIMIT`.

## API

### `POST /api/ai/get-review`

Request (`Content-Type: application/json`):

```json
{ "code": "function sum(a, b) { return a + b; }", "language": "javascript", "mode": "security" }
```

| Field | Required | Values |
| --- | --- | --- |
| `code` | Yes | Non-empty string, at most `MAX_CODE_CHARS` |
| `language` | No | `javascript`, `typescript`, `python`, `java`, `c`, `cpp`, `csharp`, `go`, `rust`, `php`, `sql`, `html`, `css`, `json`. If omitted, the model infers it. |
| `mode` | No | `general` (default), `bugs`, `security`, `performance`, `explain`, `refactor` |

**Streaming** (send `Accept: text/event-stream`):

```
event: summary
data: {"text":"The handler is vulnerable to SQL injection…"}

event: finding
data: {"finding":{"id":"F1","severity":"critical","category":"security",
       "location":{"startLine":15,"endLine":15,"verified":true},
       "title":"SQL injection","explanation":"…","suggestion":"Use a parameterised query.",
       "fixedCode":"const orders = await db.query('SELECT … WHERE customer_id = ?', [req.query.id]);"}}

event: chunk
data: {"text":"## 🔐 Security Summary\n..."}

event: done
data: {"truncated":false,"structured":{"status":"complete","findings":1,"rejected":0,"missingSections":0}}
```

- `location` is `null` when the model couldn't give reliable lines. `verified: false` means the lines are in range but weren't confirmed against quoted code (shown as "approximate").
- `structured.status`: `complete`; `partial` (output cut off, so only complete findings kept); `invalid` (malformed JSON, with parsing stopped at the error); or `unstructured` (plain text, shown as the report). `rejected` counts findings dropped by validation. `missingSections` counts report sections added by the safeguard (always 0 unless the status is `complete` and `truncated` is false).
- `truncated: true` means the answer hit `GEMINI_MAX_OUTPUT_TOKENS`. If the stream fails after it has started, it ends with `event: error` / `data: {"code":"…","message":"…"}` instead of `done`.

**Non-streaming** (any other `Accept`): `200 { "response": "<markdown>", "summary": "…", "findings": [...], "truncated": false, "structured": {...} }`.

**Errors before any output** are plain JSON with an HTTP status: `{ "error": { "code": "…", "message": "…" } }`.

| Status | Codes |
| --- | --- |
| 400 | `INVALID_JSON`, `INVALID_BODY`, `MISSING_CODE`, `INVALID_CODE`, `EMPTY_CODE`, `INVALID_LANGUAGE`, `INVALID_MODE` |
| 403 | `ORIGIN_NOT_ALLOWED` |
| 404 / 405 | `NOT_FOUND` / `METHOD_NOT_ALLOWED` |
| 413 | `PAYLOAD_TOO_LARGE`, `CODE_TOO_LONG` |
| 415 | `UNSUPPORTED_MEDIA_TYPE`, `UNSUPPORTED_ENCODING` (including any compressed request body) |
| 422 | `AI_RESPONSE_BLOCKED` (Gemini safety filters) |
| 429 | `RATE_LIMITED`, `DAILY_LIMIT_REACHED` (per IP), `AI_RATE_LIMITED` (Gemini RPM). All include `Retry-After`. |
| 500 | `INTERNAL_ERROR` |
| 502 | `AI_NETWORK_ERROR`, `AI_STREAM_ERROR`, `AI_BAD_REQUEST` |
| 503 | `DAILY_CAPACITY_REACHED`, `AI_QUOTA_EXHAUSTED`, `AI_NOT_CONFIGURED`, `AI_AUTH_FAILED`, `AI_MODEL_UNAVAILABLE`, `AI_UNAVAILABLE`, `RATE_LIMITER_UNAVAILABLE` |
| 504 | `AI_TIMEOUT` |

## Deployment (Vercel)

The Vercel project uses Node.js 24.x. The function uses Node's streaming response API (`res.write`), which Node 18+ supports, and `api/ai/get-review.js` opts into response streaming with `config.supportsResponseStreaming`.

### Deployment checklist

1. **Rotate the Gemini API key.** An early version of the code logged the first 10 characters of the key. See *Rotating the Gemini API key* below.
2. **Set up Upstash Redis** (below). It's required: without it, production returns `503 RATE_LIMITER_UNAVAILABLE`.
3. **Match `GLOBAL_DAILY_LIMIT` to your quota** (see above). Optionally tune `GEMINI_MODEL`, `GEMINI_MAX_OUTPUT_TOKENS` and the per-IP limits.
4. **Remove obsolete variables** if present: `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_SECONDS`.
5. **Custom domain?** Add it to `ALLOWED_ORIGINS` (e.g. `https://review.example.com`).
6. **Run agents' and your own dev servers from a normal terminal.** A backend started by an IDE agent may be denied network access and return `502 AI_NETWORK_ERROR` instantly (see Troubleshooting).
7. **Test on a preview deployment before production** (below): streaming, findings in the editor, Stop, limits.
8. Promote to production, then repeat the smoke test on the production URL.

The frontend is built to `frontend/dist`. `api/ai/get-review.js` is deployed as a Node.js function with `maxDuration: 60`, using dependencies from the root `package.json`. Keep the root `dependencies` identical to `Backend/package.json`; CI checks this.

### Rotating the Gemini API key

1. Open [Google AI Studio → API keys](https://aistudio.google.com/apikey) and click **Create API key**. Choose the **same Google Cloud project** as the old key, so the quota stays the same.
2. Copy the new key. Don't paste it into chat, issues or commits.
3. **Local:** edit `Backend/.env` and replace the value of `GOOGLE_GEMINI_KEY`. Restart the backend (`Ctrl+C`, then `npm run dev`) and run one review.
4. **Vercel:** open **Project → Settings → Environment Variables**, edit `GOOGLE_GEMINI_KEY`, paste the new key for **Production** and **Preview**, and save.
5. **Redeploy:** **Deployments → ⋯ on the latest deployment → Redeploy**. Environment changes only apply to new deployments.
6. Run one review on the redeployed site and confirm it works.
7. Back in AI Studio, **delete the old key**. Any copy of it, including a partial one in old logs, is then useless.

### Setting up Upstash Redis (free tier)

**Option A: Vercel Marketplace (recommended)**

1. In the Vercel dashboard, open the project → **Storage** tab → **Create Database**.
2. Choose **Upstash** → **Upstash for Redis** → **Continue**.
3. Pick the **Free** plan and a region close to your function region (Vercel's default is `iad1`, Washington D.C., so choose `us-east-1`). Create it.
4. **Connect it to this project** for Production and Preview (and Development if you use `vercel dev`).
5. Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically; the app reads them.
6. **Redeploy** so the function picks up the new variables.

**Option B: Upstash console**

1. Sign up at [console.upstash.com](https://console.upstash.com/) (free plan) → **Create Database** → **Redis**, region `us-east-1`, **Free** plan.
2. Copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` from the **REST API** section.
3. Add both to Vercel for Production and Preview, then redeploy.

**Verify:** after a review, the Upstash **Data Browser** should show keys starting with `rl:` (IPs are stored as hashes). Each review uses 6 Redis commands, far inside the free tier's allowance.

### Testing streaming on a preview deployment

Preview deployments of this project are behind **Vercel Authentication**, so:

- **In a browser:** open the preview URL while logged in to Vercel, run a review, and check that text appears progressively (not all at once at the end). In DevTools → Network, the `get-review` request should show `text/event-stream`, with events arriving over time.
- **From a terminal:** create a *Protection Bypass for Automation* secret (**Project Settings → Deployment Protection**), then:

  ```bash
  curl -N https://<preview-url>/api/ai/get-review \
    -H "x-vercel-protection-bypass: <secret>" \
    -H "Content-Type: application/json" -H "Accept: text/event-stream" \
    -d '{"code":"function f(a){return a+1}","mode":"explain","language":"javascript"}'
  ```

  `event: chunk` lines should print a few at a time over several seconds, ending with `event: done`.
- Also check: findings appear (and are highlighted in the editor) *before* the report finishes, **Stop** ends the request immediately, a 6th review within a minute returns `429`, and a request from another origin returns `403`.

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `502 AI_NETWORK_ERROR` returned instantly (a few ms) locally | The backend process can't open outbound connections, e.g. it was started by a sandboxed IDE/agent terminal. Stop it and run `cd Backend && npm run dev` from a regular terminal. Check with `curl -sI https://generativelanguage.googleapis.com`. |
| `503 AI_AUTH_FAILED` | Invalid or revoked `GOOGLE_GEMINI_KEY` (e.g. after rotation). Update it and restart or redeploy. |
| `503 AI_MODEL_UNAVAILABLE` | `GEMINI_MODEL` isn't available to your key. Check the model id in AI Studio. |
| `503 RATE_LIMITER_UNAVAILABLE` in production | Upstash isn't configured or is unreachable. See the Upstash setup. |
| Review text arrives all at once on Vercel | Streaming isn't active. Check that `api/ai/get-review.js` still exports `config.supportsResponseStreaming` and that no proxy buffers `text/event-stream`. |
| Findings say "No exact location" | The model couldn't give line numbers that match the code. They're shown without a location rather than guessed. |

## Known limitations

- **AI accuracy.** Findings are AI-generated suggestions and can be wrong or incomplete. Verified/approximate locations show how far a line reference was checked, not whether the issue is real.
- **Report repetition.** The report sometimes restates finding details instead of referring to them by id, which uses more output tokens.
- **Report completeness varies.** Each mode's schema lists its required report sections, but the model occasionally omits some (seen in roughly 1 of 3 short general-mode reviews). Missing sections are shown with a "see the Findings tab" note, not filled in. Findings are unaffected.
- **Outdated findings are all-or-nothing.** Any edit hides all markers, even edits far from the flagged lines; undoing back to the reviewed code restores them.
- **Editor intelligence.** Syntax highlighting, brackets, indentation and folding work for all 14 languages, and JSON has validation. There's no TypeScript, HTML or CSS IntelliSense (it would add a multi-MB worker).
- **Monaco download.** About 912 KB gzipped on the first visit, loaded lazily and then cached by the browser.
- **Esc in full screen.** If text is selected in the editor, the first <kbd>Esc</kbd> clears the selection (as in VS Code) and the second exits full screen.
- **Rate limiting.** Windows are fixed (a burst at a window edge can briefly reach twice the per-minute limit); limits are per IP (shared networks share a limit, and IPv6 users with many addresses can spread requests); daily counters reset at midnight UTC.
- **Origin-less requests** (e.g. `curl`) are allowed; CORS only stops browsers. The rate limits apply to everyone.

## License

ISC
