// Errors carry a status and a message a caller can act on.
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

export const badRequest = (msg, extra) => new HttpError(400, msg, extra);
export const unauthorized = (msg = 'Sign in required') => new HttpError(401, msg);
export const forbidden = (msg = 'Not allowed') => new HttpError(403, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const conflict = (msg, extra) => new HttpError(409, msg, extra);
// Deferred features return 501 with what's missing, never a plausible fake.
export const notImplemented = (msg) => new HttpError(501, msg);
// "Your config is wrong" — fail loudly, don't retry.
export const misconfigured = (msg) => new HttpError(503, msg, { code: 'misconfigured' });
