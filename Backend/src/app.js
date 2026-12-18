const express = require('express');
const { createAiRouter } = require('./routes/ai.routes.js');
const { createAiService } = require('./services/ai.service');
const { createRateLimiter } = require('./middleware/rateLimit');
const { corsMiddleware } = require('./middleware/cors');
const { errorHandler, notFound } = require('./middleware/errorHandler');

/**
 * Builds the Express app. Dependencies can be injected (tests pass a fake AI
 * service or one pointed at a local fake Gemini server).
 */
function createApp({ ai = createAiService(), rateLimiter = createRateLimiter() } = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(corsMiddleware);

  app.get('/', (req, res) => {
    res.send('Hello World!');
  });

  // Same path locally (via the Vite proxy) and on Vercel (api/ai/get-review.js).
  app.use('/api/ai', createAiRouter({ ai, rateLimiter }));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
