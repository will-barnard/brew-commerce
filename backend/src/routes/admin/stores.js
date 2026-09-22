import { Router } from 'express';
import { ah, json, int } from '../../lib/http.js';
import * as stores from '../../services/stores.js';
import * as secrets from '../../services/secrets.js';
import * as shipping from '../../services/shipping.js';
import * as catalog from '../../services/catalog.js';
import { sendTest } from '../../services/email.js';
import { taxSummary } from '../../services/orders.js';

const r = Router();
const sid = (req) => int(req.params.storeId, 'store id', { min: 1 });

r.get('/', ah(async (_req, res) => res.json(await stores.listStores())));
r.post('/', json, ah(async (req, res) => res.status(201).json(await stores.createStore(req.body))));
r.get('/:storeId', ah(async (req, res) => {
  const id = sid(req);
  const [store, policies, secretInfo] = await Promise.all([stores.getStore(id), stores.getPolicies(id), secrets.describeSecrets(id)]);
  res.json({ ...store, policies, secrets: secretInfo, secretsConfigured: secrets.secretsConfigured() });
}));
r.patch('/:storeId', json, ah(async (req, res) => res.json(await stores.updateStore(sid(req), req.body))));

r.post('/:storeId/domains', json, ah(async (req, res) => res.status(201).json(await stores.addDomain(sid(req), req.body.hostname))));
r.delete('/:storeId/domains/:domainId', ah(async (req, res) => res.json(await stores.removeDomain(sid(req), int(req.params.domainId, 'domain id')))));

r.put('/:storeId/policies', json, ah(async (req, res) => res.json(await stores.updatePolicies(sid(req), req.body))));

// Write-only: the key goes in, only last4 ever comes back.
r.put('/:storeId/secrets/:kind', json, ah(async (req, res) => {
  await secrets.setSecret(sid(req), req.params.kind, req.body.value);
  res.json(await secrets.describeSecrets(sid(req)));
}));
r.delete('/:storeId/secrets/:kind', ah(async (req, res) => {
  await secrets.deleteSecret(sid(req), req.params.kind);
  res.json(await secrets.describeSecrets(sid(req)));
}));
r.post('/:storeId/test-email', json, ah(async (req, res) => res.json(await sendTest(sid(req), req.body.to || req.user.email))));

// Shipping
r.get('/:storeId/shipping', ah(async (req, res) => res.json(await shipping.getShipping(sid(req)))));
r.post('/:storeId/shipping/zones', json, ah(async (req, res) => res.status(201).json(await shipping.createZone(sid(req), req.body))));
r.patch('/:storeId/shipping/zones/:zoneId', json, ah(async (req, res) => res.json(await shipping.updateZone(sid(req), int(req.params.zoneId, 'zone id'), req.body))));
r.delete('/:storeId/shipping/zones/:zoneId', ah(async (req, res) => { await shipping.deleteZone(sid(req), int(req.params.zoneId, 'zone id')); res.json({ ok: true }); }));
r.post('/:storeId/shipping/profiles', json, ah(async (req, res) => res.status(201).json(await shipping.createProfile(sid(req), req.body))));
r.patch('/:storeId/shipping/profiles/:profileId', json, ah(async (req, res) => res.json(await shipping.renameProfile(sid(req), int(req.params.profileId, 'profile id'), req.body))));
r.delete('/:storeId/shipping/profiles/:profileId', ah(async (req, res) => { await shipping.deleteProfile(sid(req), int(req.params.profileId, 'profile id')); res.json({ ok: true }); }));
r.put('/:storeId/shipping/profiles/:profileId/rates/:zoneId', json, ah(async (req, res) =>
  res.json(await shipping.setRate(sid(req), int(req.params.profileId, 'profile id'), int(req.params.zoneId, 'zone id'), req.body))));
r.delete('/:storeId/shipping/profiles/:profileId/rates/:zoneId', ah(async (req, res) => {
  await shipping.deleteRate(sid(req), int(req.params.profileId, 'profile id'), int(req.params.zoneId, 'zone id'));
  res.json({ ok: true });
}));

// Products (store-scoped list/create; everything else by product id in products.js)
r.get('/:storeId/products', ah(async (req, res) => res.json(await catalog.listProducts(sid(req)))));
r.post('/:storeId/products', json, ah(async (req, res) => res.status(201).json(await catalog.createProduct(sid(req), req.body))));
r.post('/:storeId/products/apply-profile', json, ah(async (req, res) => {
  const ids = (req.body.productIds || []).map((x) => int(x, 'product id'));
  res.json(await catalog.applyProfile(sid(req), ids, req.body.profileId ? int(req.body.profileId, 'profile id') : null));
}));

r.get('/:storeId/tax-summary', ah(async (req, res) => {
  const from = String(req.query.from || ''); const to = String(req.query.to || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw Object.assign(new Error('from and to must be YYYY-MM-DD'), { status: 400 });
  res.json(await taxSummary(sid(req), from, to));
}));

export default r;
