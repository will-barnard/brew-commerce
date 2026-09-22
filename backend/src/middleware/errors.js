import { HttpError } from '../lib/errors.js';

export function errorHandler(err, req, res, _next) {
  const status = err.status || err.statusCode || 500;
  if (err.code === 'misconfigured') console.warn(`[config] ${req.method} ${req.originalUrl}: ${err.message}`);
  else if (status >= 500 && status !== 501) console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  // Our own HttpErrors (including 501 seams and 503 misconfiguration) are
  // written for the caller; anything else that's a 5xx stays generic.
  const safe = err instanceof HttpError || status < 500;
  const body = { error: safe ? err.message : 'Something went wrong on our side' };
  if (safe && err.code) body.code = err.code;
  if (safe && err.details) body.details = err.details;
  res.status(status).json(body);
}
