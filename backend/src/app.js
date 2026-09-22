import express from 'express';
import health from './routes/health.js';
import context from './routes/context.js';
import webhooks from './routes/webhooks.js';
import admin from './routes/admin/index.js';
import storefront from './routes/storefront.js';
import media from './routes/media.js';
import { errorHandler } from './middleware/errors.js';
import { notFound } from './lib/errors.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  // Order matters: webhooks (raw body) and image uploads (streamed) must see
  // an untouched request, so there is no global body parser — each JSON
  // route opts in with lib/http.js `json`.
  app.use('/api', health);
  app.use('/api/webhooks', webhooks);
  app.use('/api', context);
  app.use('/api/admin', admin);
  app.use('/api/store', storefront);
  app.use('/media', media);

  app.use((_req, _res, next) => next(notFound()));
  app.use(errorHandler);
  return app;
}
