// Checkout on the store's own domain with Stripe Checkout Elements
// (ui_mode: elements). Our Postgres is the catalog; Stripe gets inline
// price_data, so there's nothing mirrored in Stripe to keep in sync.
//
// Flow: POST /api/checkout reserves stock + creates a pending order + a
// session → the page mounts Stripe's address/payment fields → on address,
// POST /api/checkout/shipping prices shipping server-side and updates the
// session (permissions.update_shipping_details = server_only, so the shopper
// can't pay with an address that doesn't match the rate) → webhook marks paid.
import { config } from '../config.js';
import { query, tx } from '../db/pool.js';
import { badRequest, conflict, notFound, HttpError } from '../lib/errors.js';
import { stripe, SHIPPING_TAX_CODE } from './stripe.js';
import { reserve, releaseOrder } from './inventory.js';
import { variantTitle } from './catalog.js';
import * as shipping from './shipping.js';
import { markExpired } from './orders.js';

const MAX_QTY = 20;

function cleanCart(items) {
  if (!Array.isArray(items) || !items.length) throw badRequest('Your cart is empty');
  const merged = new Map();
  for (const i of items) {
    const id = Number(i.variantId); const qty = Number(i.qty);
    if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1) throw badRequest('Invalid cart item');
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  for (const [, q] of merged) if (q > MAX_QTY) throw badRequest(`Max ${MAX_QTY} of one item per order`);
  return merged;
}

export async function startCheckout(store, host, items) {
  if (!store.active) throw new HttpError(403, 'This store isn’t open yet');
  const cart = cleanCart(items);
  const s = stripe(); // fail before reserving anything if Stripe isn't configured

  const { rows: variants } = await query(
    `SELECT v.*, p.title, p.slug, p.tax_code, p.status, p.store_id,
       COALESCE(p.shipping_profile_id, st.default_shipping_profile_id) AS profile_id,
       (SELECT cached_path FROM product_images i WHERE i.product_id = p.id ORDER BY sort, id LIMIT 1) AS image
     FROM variants v JOIN products p ON p.id = v.product_id JOIN stores st ON st.id = p.store_id
     WHERE v.id = ANY($1::bigint[])`, [[...cart.keys()]]);
  for (const id of cart.keys()) {
    const v = variants.find((x) => x.id === id);
    if (!v || v.store_id !== store.id || v.status !== 'active' || v.archived) {
      throw badRequest('Something in your cart is no longer available', { details: { variantId: id } });
    }
  }

  // Reserve stock + pending order atomically. Two buyers can never both get the last medium.
  const expiresAt = new Date(Date.now() + config.checkoutTtlMinutes * 60e3);
  const order = await tx(async (c) => {
    const { rows: [{ n }] } = await c.query(
      'UPDATE stores SET next_order_number = next_order_number + 1 WHERE id = $1 RETURNING next_order_number - 1 AS n', [store.id]);
    let subtotal = 0;
    for (const v of variants) subtotal += v.price_cents * cart.get(v.id);
    const { rows: [o] } = await c.query(
      `INSERT INTO orders (store_id, number, currency, subtotal_cents, total_cents, expires_at)
       VALUES ($1, $2, $3, $4, $4, $5) RETURNING *`, [store.id, n, store.currency, subtotal, expiresAt]);
    for (const v of variants) {
      const qty = cart.get(v.id);
      if (!(await reserve(c, v.id, qty, o.id))) {
        throw conflict(`${v.title} (${variantTitle(v)}) just sold out`, { details: { variantId: v.id, soldOut: true } });
      }
      await c.query(
        `INSERT INTO order_items (order_id, variant_id, qty, unit_price_cents, title, variant_title, sku, shipping_profile_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [o.id, v.id, qty, v.price_cents, v.title, variantTitle(v), v.sku, v.profile_id]);
    }
    return o;
  });

  const base = `https://${host}`;
  const params = {
    mode: 'payment',
    ui_mode: 'elements',
    return_url: `${base}/checkout/complete?session_id={CHECKOUT_SESSION_ID}`,
    line_items: variants.map((v) => ({
      quantity: cart.get(v.id),
      price_data: {
        currency: store.currency,
        unit_amount: v.price_cents,
        tax_behavior: 'exclusive',
        product_data: {
          name: `${v.title} — ${variantTitle(v)}`,
          tax_code: v.tax_code,
          ...(v.image ? { images: [`${base}/media/${v.image}`] } : {}),
          metadata: { variant_id: String(v.id) },
        },
      },
    })),
    shipping_address_collection: { allowed_countries: ['US'] },
    permissions: { update_shipping_details: 'server_only' },
    automatic_tax: { enabled: config.stripe.automaticTax },
    expires_at: Math.floor(expiresAt.getTime() / 1000),
    metadata: { order_id: String(order.id), store_id: String(store.id) },
    payment_intent_data: {
      metadata: { order_id: String(order.id), store_id: String(store.id) },
      ...(store.descriptor_suffix ? { statement_descriptor_suffix: store.descriptor_suffix } : {}),
    },
  };

  let session;
  try {
    session = await s.checkout.sessions.create(params, { idempotencyKey: `order-${order.id}` });
  } catch (err) {
    // Couldn't open a session — give the stock back now rather than in 30 minutes.
    await tx(async (c) => {
      const { rows } = await c.query(`SELECT status FROM orders WHERE id = $1 FOR UPDATE`, [order.id]);
      if (rows[0]?.status === 'pending') {
        await releaseOrder(c, order.id);
        await c.query(`UPDATE orders SET status = 'canceled', flag = $2, updated_at = now() WHERE id = $1`, [order.id, `Stripe: ${err.message}`.slice(0, 300)]);
      }
    });
    console.error('[checkout] session create failed', err.message);
    throw new HttpError(502, 'Payment provider is unavailable right now — please try again in a minute');
  }
  await query('UPDATE orders SET stripe_session_id = $2, livemode = $3 WHERE id = $1', [order.id, session.id, session.livemode]);
  return { clientSecret: session.client_secret, sessionId: session.id, orderNumber: order.number };
}

async function orderForSession(store, sessionId) {
  const { rows } = await query('SELECT * FROM orders WHERE stripe_session_id = $1 AND store_id = $2', [sessionId, store.id]);
  if (!rows[0]) throw notFound('Checkout not found');
  return rows[0];
}

// Response shape matches what the page returns from runServerUpdate's callback.
export async function updateShipping(store, sessionId, details) {
  const order = await orderForSession(store, sessionId);
  if (order.status !== 'pending') return { type: 'error', message: 'This checkout has ended. Please start again from your cart.' };
  const addr = details?.address || {};
  if (!details?.name || !addr.line1 || !addr.city || !addr.state || !addr.postal_code) {
    return { type: 'error', message: 'Please complete your shipping address.' };
  }
  if (addr.country && addr.country !== 'US') return { type: 'error', message: 'We only ship within the US right now.' };

  const { rows: items } = await query('SELECT shipping_profile_id AS "profileId", qty FROM order_items WHERE order_id = $1', [order.id]);
  const q = await shipping.quote(store.id, addr.state, items);
  if (!q.ok) return { type: 'error', message: q.message };

  const shippingDetails = {
    name: String(details.name).slice(0, 200),
    address: { line1: addr.line1, line2: addr.line2 || undefined, city: addr.city, state: addr.state, postal_code: addr.postal_code, country: 'US' },
  };
  const estimate = q.minDays || q.maxDays ? {
    delivery_estimate: {
      ...(q.minDays ? { minimum: { unit: 'business_day', value: q.minDays } } : {}),
      ...(q.maxDays ? { maximum: { unit: 'business_day', value: q.maxDays } } : {}),
    },
  } : {};
  await stripe().checkout.sessions.update(sessionId, {
    collected_information: { shipping_details: shippingDetails },
    shipping_options: [{
      shipping_rate_data: {
        display_name: 'Standard shipping',
        type: 'fixed_amount',
        fixed_amount: { amount: q.cents, currency: store.currency },
        tax_behavior: 'exclusive',
        tax_code: SHIPPING_TAX_CODE,
        ...estimate,
      },
    }],
  });
  await query('UPDATE orders SET ship_to = $2, shipping_zone_id = $3, shipping_cents = $4, updated_at = now() WHERE id = $1',
    [order.id, JSON.stringify(shippingDetails), q.zoneId, q.cents]);
  return { type: 'object', value: { succeeded: true } };
}

export async function status(store, sessionId) {
  const order = await orderForSession(store, sessionId);
  let stripeStatus = null;
  if (order.status === 'pending') {
    const session = await stripe().checkout.sessions.retrieve(sessionId);
    stripeStatus = { status: session.status, paymentStatus: session.payment_status };
  }
  return { orderNumber: order.number, status: order.status, email: order.email, stripe: stripeStatus };
}

// Shopper backed out of the checkout page: release immediately instead of
// holding their sizes for 30 minutes. Best effort — expiry covers the rest.
export async function abandon(store, sessionId) {
  const order = await orderForSession(store, sessionId);
  if (order.status !== 'pending') return { ok: true };
  try { await stripe().checkout.sessions.expire(sessionId); } catch (err) {
    // Already complete/expired on Stripe's side; the webhook will sort it out.
    return { ok: false, reason: err.message };
  }
  // Release now; the checkout.session.expired webhook that follows is then a no-op.
  await tx((c) => markExpired(c, order.id));
  return { ok: true };
}
