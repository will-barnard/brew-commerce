// Order lifecycle: pending → paid → fulfilled, plus expired / canceled / refunded.
// Stripe webhooks are the source of truth for "paid"; every transition locks
// the order row and checks the current status, so replays are harmless.
import { query, tx } from '../db/pool.js';
import { badRequest, notFound, notImplemented } from '../lib/errors.js';
import { stripe } from './stripe.js';
import { releaseOrder, resellOrder } from './inventory.js';
import * as email from './email.js';

async function lock(c, orderId) {
  const { rows } = await c.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  return rows[0] || null;
}

const orderIdFromSession = (session) => Number(session.metadata?.order_id) || null;

/** checkout.session.completed / async_payment_succeeded / reconciliation. Returns order id if newly paid. */
export async function markPaid(c, session) {
  const orderId = orderIdFromSession(session);
  if (!orderId) return null; // not one of ours (another app on the same Stripe account)
  if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') return null; // async method still processing
  const o = await lock(c, orderId);
  if (!o || !['pending', 'expired', 'canceled'].includes(o.status)) return null;
  let flag = o.flag;
  if (o.status !== 'pending') {
    // Stock was already released; take it again and flag for a look.
    await resellOrder(c, orderId);
    flag = `Paid after the order was ${o.status} — stock re-taken, check for oversell`;
  }
  const ship = session.collected_information?.shipping_details || o.ship_to;
  const td = session.total_details || {};
  await c.query(
    `UPDATE orders SET status = 'paid', paid_at = now(), livemode = $2, email = $3, ship_to = $4,
       stripe_payment_intent = $5, subtotal_cents = $6, shipping_cents = $7, tax_cents = $8, total_cents = $9,
       flag = $10, updated_at = now()
     WHERE id = $1`,
    [orderId, session.livemode, session.customer_details?.email || o.email, ship ? JSON.stringify(ship) : null,
      typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || null,
      session.amount_subtotal ?? o.subtotal_cents, td.amount_shipping ?? o.shipping_cents, td.amount_tax ?? 0,
      session.amount_total ?? o.total_cents, flag]);
  return orderId;
}

export async function markExpired(c, orderId, reason = 'expired') {
  const o = await lock(c, orderId);
  if (!o || o.status !== 'pending') return false;
  await releaseOrder(c, orderId);
  await c.query(`UPDATE orders SET status = $2, updated_at = now() WHERE id = $1`, [orderId, reason]);
  return true;
}

export async function expireFromSession(c, session) {
  const orderId = orderIdFromSession(session);
  return orderId ? markExpired(c, orderId) : false;
}

export async function applyRefund(c, charge) {
  const pi = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (!pi) return;
  const { rows } = await c.query('SELECT id FROM orders WHERE stripe_payment_intent = $1 FOR UPDATE', [pi]);
  if (!rows[0]) return;
  const full = charge.refunded === true || charge.amount_refunded >= charge.amount;
  // Refunds don't restock automatically: whether the shirt comes back is Will's call (adjust in admin).
  await c.query(
    `UPDATE orders SET refunded_cents = $2, status = CASE WHEN $3 THEN 'refunded' ELSE status END, updated_at = now() WHERE id = $1`,
    [rows[0].id, charge.amount_refunded, full]);
}

export async function applyDispute(c, dispute) {
  const pi = typeof dispute.payment_intent === 'string' ? dispute.payment_intent : dispute.payment_intent?.id;
  if (!pi) return null;
  const { rows } = await c.query(
    `UPDATE orders SET disputed_at = now(), flag = $2, updated_at = now() WHERE stripe_payment_intent = $1 RETURNING id`,
    [pi, `Dispute opened: ${dispute.reason || 'unknown reason'} — respond in the Stripe dashboard`]);
  return rows[0]?.id || null;
}

// After commit: send confirmation email. Failure is logged and retried by the job loop.
export async function afterPaid(orderId) {
  try { await email.sendOrderConfirmation(orderId); } catch (err) {
    console.warn(`[orders] confirmation email for order ${orderId} deferred: ${err.message}`);
  }
}

/** Every minute: pending orders past expiry. Ask Stripe first — it may have been paid while we weren't listening. */
export async function sweepExpired() {
  const { rows } = await query(
    `SELECT id, stripe_session_id FROM orders WHERE status = 'pending' AND expires_at < now() - interval '2 minutes' LIMIT 50`);
  for (const o of rows) {
    try {
      if (o.stripe_session_id) {
        const session = await stripe().checkout.sessions.retrieve(o.stripe_session_id);
        if (session.status === 'complete') {
          const paid = await tx((c) => markPaid(c, session));
          if (paid) await afterPaid(paid);
          continue;
        }
        if (session.status === 'open') continue; // Stripe hasn't expired it yet
      }
      await tx((c) => markExpired(c, o.id));
    } catch (err) {
      console.warn(`[sweep] order ${o.id}: ${err.message}`);
    }
  }
}

/** Boot + hourly: backfill anything stuck in pending (missed webhooks, downtime). */
export async function reconcile() {
  const { rows } = await query(
    `SELECT id, stripe_session_id FROM orders WHERE status = 'pending' AND stripe_session_id IS NOT NULL
       AND created_at > now() - interval '3 days'`);
  for (const o of rows) {
    try {
      const session = await stripe().checkout.sessions.retrieve(o.stripe_session_id);
      if (session.status === 'complete') {
        const paid = await tx((c) => markPaid(c, session));
        if (paid) { console.log(`[reconcile] backfilled paid order ${paid}`); await afterPaid(paid); }
      } else if (session.status === 'expired') {
        await tx((c) => markExpired(c, o.id));
      }
    } catch (err) {
      console.warn(`[reconcile] order ${o.id}: ${err.message}`);
    }
  }
  // Paid orders whose confirmation never went out (Resend down, key missing then added).
  const { rows: unsent } = await query(
    `SELECT id FROM orders WHERE status IN ('paid', 'fulfilled') AND confirmation_sent_at IS NULL
       AND paid_at > now() - interval '3 days' LIMIT 20`);
  for (const o of unsent) await afterPaid(o.id);
}

// ── Admin ────────────────────────────────────────────────────────────────
export async function listOrders({ storeId, status, includeArchived, limit = 100 }) {
  const where = ["o.status <> 'pending' OR o.expires_at > now()"];
  const params = [];
  if (storeId) { params.push(storeId); where.push(`o.store_id = $${params.length}`); }
  if (status === 'to_ship') where.push(`o.status = 'paid'`);
  else if (status) { params.push(status); where.push(`o.status = $${params.length}`); }
  if (!includeArchived) where.push('o.archived_at IS NULL');
  params.push(Math.min(Number(limit) || 100, 500));
  const { rows } = await query(
    `SELECT o.id, o.number, o.status, o.email, o.ship_to, o.total_cents, o.currency, o.livemode, o.flag, o.created_at, o.paid_at,
       s.name AS store_name, s.id AS store_id,
       (SELECT COALESCE(sum(qty), 0)::int FROM order_items WHERE order_id = o.id) AS units
     FROM orders o JOIN stores s ON s.id = o.store_id
     WHERE (${where.join(') AND (')})
     ORDER BY o.created_at ${status === 'to_ship' ? 'ASC' : 'DESC'} LIMIT $${params.length}`, params);
  return rows;
}

export async function getOrder(id) {
  const { rows } = await query(
    `SELECT o.*, s.name AS store_name, s.slug AS store_slug, s.ship_from_address, s.support_email
     FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1`, [id]);
  if (!rows[0]) throw notFound('Order not found');
  const [{ rows: items }, { rows: shipments }] = await Promise.all([
    query(`SELECT oi.*, v.weight_oz FROM order_items oi LEFT JOIN variants v ON v.id = oi.variant_id WHERE order_id = $1 ORDER BY oi.id`, [id]),
    query('SELECT * FROM shipments WHERE order_id = $1 ORDER BY shipped_at', [id]),
  ]);
  const weightOz = items.reduce((t, i) => t + (Number(i.weight_oz) || 0) * i.qty, 0);
  return { ...rows[0], items, shipments, weight_oz: weightOz || null };
}

export async function ship(id, { carrier, tracking, label_cost_cents }) {
  if (!carrier || !tracking) throw badRequest('Carrier and tracking number are required');
  const cost = label_cost_cents === '' || label_cost_cents == null ? null : Number(label_cost_cents);
  if (cost != null && (!Number.isInteger(cost) || cost < 0)) throw badRequest('Label cost must be whole cents');
  const shipped = await tx(async (c) => {
    const o = await lock(c, id);
    if (!o) throw notFound('Order not found');
    if (o.status !== 'paid') throw badRequest(`Only paid orders can be shipped (this one is ${o.status})`);
    await c.query('INSERT INTO shipments (order_id, carrier, tracking, label_cost_cents) VALUES ($1, $2, $3, $4)',
      [id, String(carrier).trim(), String(tracking).trim(), cost]);
    await c.query(`UPDATE orders SET status = 'fulfilled', updated_at = now() WHERE id = $1`, [id]);
    return true;
  });
  if (shipped) {
    email.sendShipped(id).catch((err) => console.warn(`[orders] shipped email for ${id} failed: ${err.message}`));
  }
  return getOrder(id);
}

export async function refund() {
  // Phase 5. Until then: refund in the Stripe dashboard; charge.refunded syncs it here.
  throw notImplemented('Refunds from the admin arrive in Phase 5. Refund in the Stripe dashboard for now — the order updates automatically via webhook.');
}

export async function archiveTestOrders() {
  const { rowCount } = await query(`UPDATE orders SET archived_at = now() WHERE livemode = false AND archived_at IS NULL`);
  return { archived: rowCount };
}

// Cross-check against Stripe's tax report when filing ST-1.
export async function taxSummary(storeId, from, to) {
  const { rows } = await query(
    `SELECT count(*)::int AS orders, COALESCE(sum(tax_cents), 0)::int AS tax_cents,
       COALESCE(sum(subtotal_cents), 0)::int AS subtotal_cents, COALESCE(sum(shipping_cents), 0)::int AS shipping_cents
     FROM orders WHERE store_id = $1 AND livemode = true AND status IN ('paid', 'fulfilled', 'refunded')
       AND paid_at >= $2::date AND paid_at < ($3::date + 1)`, [storeId, from, to]);
  return rows[0];
}
