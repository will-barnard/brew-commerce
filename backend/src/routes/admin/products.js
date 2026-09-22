import { Router } from 'express';
import { ah, json, int } from '../../lib/http.js';
import * as catalog from '../../services/catalog.js';
import * as inventory from '../../services/inventory.js';
import * as media from '../../services/media.js';
import { getStore } from '../../services/stores.js';

const r = Router();
const pid = (req) => int(req.params.productId, 'product id', { min: 1 });
const vid = (req) => int(req.params.variantId, 'variant id', { min: 1 });

r.get('/products/:productId', ah(async (req, res) => res.json(await catalog.getProduct(pid(req)))));
r.patch('/products/:productId', json, ah(async (req, res) => res.json(await catalog.updateProduct(pid(req), req.body))));

r.post('/products/:productId/variants', json, ah(async (req, res) =>
  res.status(201).json(await catalog.createVariant(pid(req), req.body, req.user.id))));
r.patch('/variants/:variantId', json, ah(async (req, res) => res.json(await catalog.updateVariant(vid(req), req.body))));
r.delete('/variants/:variantId', ah(async (req, res) => { await catalog.archiveVariant(vid(req)); res.json({ ok: true }); }));
r.post('/variants/:variantId/adjust', json, ah(async (req, res) => res.json(await inventory.adjust(vid(req), req.body, req.user.id))));
r.get('/variants/:variantId/movements', ah(async (req, res) => res.json(await inventory.movements(vid(req)))));

// Image upload: raw body streamed to disk — no JSON parser on this route.
// Content-Type is the image type; ?alt= carries alt text.
r.post('/products/:productId/images', ah(async (req, res) => {
  const productId = pid(req);
  const store = await getStore(await catalog.productStoreId(productId));
  res.status(201).json(await media.uploadImage(req, productId, store.slug, String(req.query.alt || '')));
}));
r.put('/products/:productId/images/order', json, ah(async (req, res) => {
  await media.reorderImages(pid(req), (req.body.ids || []).map((x) => int(x, 'image id')));
  res.json({ ok: true });
}));
r.delete('/images/:imageId', ah(async (req, res) => { await media.deleteImage(int(req.params.imageId, 'image id')); res.json({ ok: true }); }));

export default r;
