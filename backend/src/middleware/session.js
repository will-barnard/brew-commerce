import { userForToken } from '../services/auth.js';
import { unauthorized } from '../lib/errors.js';
import { isProd } from '../config.js';

export const COOKIE = 'bc_session';

export function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Host-only cookie (no Domain attribute), so it's sent to store.brew.rip and
// never to a store domain. SameSite=Strict covers CSRF for the admin.
export function setSessionCookie(res, { token, maxAgeMs }) {
  res.cookie(COOKIE, token, { httpOnly: true, secure: isProd, sameSite: 'strict', maxAge: maxAgeMs, path: '/' });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE, { path: '/' });
}

export async function loadUser(req, _res, next) {
  try {
    req.user = await userForToken(readCookie(req, COOKIE));
    next();
  } catch (err) { next(err); }
}

export function requireUser(req, _res, next) {
  if (!req.user) return next(unauthorized());
  next();
}
