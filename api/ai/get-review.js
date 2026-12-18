/**
 * Vercel serverless function for /api/ai/get-review.
 *
 * Exports the Express app, so production runs the exact same middleware stack as
 * local development (CORS, rate limiting, body limits, validation, error handling).
 * Vercel passes the original URL (/api/ai/get-review), which the app routes under
 * /api/ai. Express apps bypass Vercel's body helpers, so express.json() reads the
 * raw request stream as it does locally.
 *
 * This file uses ESM syntax so Vercel can read `config` statically; Vercel compiles
 * it to CommonJS. `supportsResponseStreaming` lets Server-Sent Events reach the
 * browser as they're written instead of being buffered until the response ends.
 */
import { createApp } from '../../Backend/src/app.js';

export const config = {
  supportsResponseStreaming: true,
};

export default createApp();
