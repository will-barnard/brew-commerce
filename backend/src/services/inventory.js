// Append-only ledger. variants.stock_on_hand is its running total and is
// only ever changed in the same transaction as a movement row.
import { query, tx } from '../db/pool.js';
import { badRequest, conflict } from '../lib/errors.js';

export async function adjust(variantId, { delta, reason = 'adjust', note }, adminUserId) {
  const d = Number(delta);
  if (!Number.isInteger(d) || d === 0) throw badRequest('Delta must be a non-zero whole number');
  if (!['restock', 'adjust'].includes(reason)) throw badRequest('Admin movements are restock or adjust');
  return tx(async (c) => {
    const { rows } = await c.query(
      'UPDATE variants SET stock_on_hand = stock_on_hand + $2 WHERE id = $1 AND stock_on_hand + $2 >= 0 RETURNING *',
      [variantId, d]);
    if (!rows[0]) throw conflict('That would take stock below zero');
    await c.query('INSERT INTO inventory_movements (variant_id, delta, reason, note, admin_user_id) VALUES ($1, $2, $3, $4, $5)',
      [variantId, d, reason, note || null, adminUserId]);
    return rows[0];
  });
}

export async function movements(variantId) {
  const { rows } = await query(
    `SELECT m.*, o.number AS order_number, u.email AS admin_email FROM inventory_movements m
     LEFT JOIN orders o ON o.id = m.order_id LEFT JOIN admin_users u ON u.id = m.admin_user_id
     WHERE m.variant_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 200`, [variantId]);
  return rows;
}

// Called inside checkout's transaction. Zero rows updated = sold out.
export async function reserve(c, variantId, qty, orderId) {
  const { rowCount } = await c.query(
    'UPDATE variants SET stock_on_hand = stock_on_hand - $2 WHERE id = $1 AND stock_on_hand >= $2', [variantId, qty]);
  if (!rowCount) return false;
  await c.query(`INSERT INTO inventory_movements (variant_id, delta, reason, order_id) VALUES ($1, $2, 'reserve', $3)`,
    [variantId, -qty, orderId]);
  return true;
}

// Give back everything an order reserved. Caller holds the order row lock
// and has checked the order is still pending, so this runs at most once.
export async function releaseOrder(c, orderId) {
  const { rows } = await c.query('SELECT variant_id, qty FROM order_items WHERE order_id = $1 AND variant_id IS NOT NULL', [orderId]);
  for (const r of rows) {
    await c.query('UPDATE variants SET stock_on_hand = stock_on_hand + $2 WHERE id = $1', [r.variant_id, r.qty]);
    await c.query(`INSERT INTO inventory_movements (variant_id, delta, reason, order_id) VALUES ($1, $2, 'release', $3)`,
      [r.variant_id, r.qty, orderId]);
  }
}

// An order that expired (stock released) and then got paid anyway — take
// the stock again unconditionally; it may go negative, and the order is flagged.
export async function resellOrder(c, orderId) {
  const { rows } = await c.query('SELECT variant_id, qty FROM order_items WHERE order_id = $1 AND variant_id IS NOT NULL', [orderId]);
  for (const r of rows) {
    await c.query('UPDATE variants SET stock_on_hand = stock_on_hand - $2 WHERE id = $1', [r.variant_id, r.qty]);
    await c.query(`INSERT INTO inventory_movements (variant_id, delta, reason, order_id, note) VALUES ($1, $2, 'sale', $3, 'Paid after expiry')`,
      [r.variant_id, -r.qty, orderId]);
  }
}
