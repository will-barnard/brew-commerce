import { Router } from 'express';
import { ah, json, int } from '../../lib/http.js';
import * as orders from '../../services/orders.js';
import { trackingUrl } from '../../services/email.js';

const r = Router();
const oid = (req) => int(req.params.orderId, 'order id', { min: 1 });

r.get('/', ah(async (req, res) => res.json(await orders.listOrders({
  storeId: req.query.storeId ? int(req.query.storeId, 'store id') : null,
  status: req.query.status || null,
  includeArchived: req.query.archived === '1',
}))));
r.get('/:orderId', ah(async (req, res) => {
  const o = await orders.getOrder(oid(req));
  res.json({ ...o, shipments: o.shipments.map((s) => ({ ...s, url: trackingUrl(s.carrier, s.tracking) })) });
}));
r.post('/:orderId/ship', json, ah(async (req, res) => res.json(await orders.ship(oid(req), req.body))));
r.post('/:orderId/refund', ah(async () => orders.refund()));

export default r;
