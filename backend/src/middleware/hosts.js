import { config } from '../config.js';
import { storeForHost } from '../services/stores.js';
import { notFound } from '../lib/errors.js';

// nginx-proxy → frontend nginx → here; frontend nginx forwards the original Host.
export const hostOf = (req) => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');

export const isAdminHost = (req) => hostOf(req) === config.adminHost;

// Admin and webhook routes 404 on every domain except the admin host, so a
// store domain can never be used to reach them.
export function adminHostOnly(req, _res, next) {
  if (!isAdminHost(req)) return next(notFound());
  next();
}

// Storefront routes: resolve Host → store. Unknown host is a plain 404,
// never a fallback to some default store.
export async function storeFromHost(req, _res, next) {
  try {
    const store = await storeForHost(hostOf(req));
    // Inactive stores still render (a preview while it's being set up);
    // checkout refuses them. See services/checkout.js.
    if (!store) return next(notFound('No store at this address'));
    req.store = store;
    next();
  } catch (err) { next(err); }
}
