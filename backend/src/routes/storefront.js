import { Router } from 'express';
import { ah, json } from '../lib/http.js';
import { storeFromHost } from '../middleware/hosts.js';
import * as catalog from '../services/catalog.js';
import * as checkout from '../services/checkout.js';
import { getPolicies } from '../services/stores.js';
import { hostOf } from '../middleware/hosts.js';

const r = Router();
r.use(storeFromHost);

r.get('/home', ah(async (req, res) => res.json(await catalog.publicHome(req.store.id))));
r.get('/products', ah(async (req, res) => res.json(await catalog.publicProducts(req.store.id))));
r.get('/products/:slug', ah(async (req, res) => res.json(await catalog.publicProductBySlug(req.store.id, req.params.slug))));

r.get('/policies', ah(async (req, res) => {
  const p = await getPolicies(req.store.id);
  res.json({ ...p, support_email: req.store.support_email, store_name: req.store.name });
}));

r.post('/checkout', json, ah(async (req, res) => res.json(await checkout.startCheckout(req.store, hostOf(req), req.body.items))));
r.post('/checkout/shipping', json, ah(async (req, res) =>
  res.json(await checkout.updateShipping(req.store, String(req.body.sessionId || ''), req.body.shippingDetails))));
r.get('/checkout/status', ah(async (req, res) => res.json(await checkout.status(req.store, String(req.query.session_id || '')))));
r.post('/checkout/abandon', json, ah(async (req, res) => res.json(await checkout.abandon(req.store, String(req.body.sessionId || '')))));

export default r;
