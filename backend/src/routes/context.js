// First call the SPA makes: which app am I (admin or a store), and with what config.
import { Router } from 'express';
import { ah } from '../lib/http.js';
import { config } from '../config.js';
import { isAdminHost, hostOf } from '../middleware/hosts.js';
import { storeForHost, publicStore } from '../services/stores.js';
import { notFound } from '../lib/errors.js';

const r = Router();
r.get('/context', ah(async (req, res) => {
  if (isAdminHost(req)) return res.json({ mode: 'admin' });
  const store = await storeForHost(hostOf(req));
  if (!store) throw notFound('No store at this address');
  res.json({ mode: 'store', store: publicStore(store), stripePublishableKey: config.stripe.publishableKey || null });
}));
export default r;
