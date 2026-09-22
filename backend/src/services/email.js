// Order emails through Resend, one sending-only key per store (stored
// encrypted), from the store's own from_email with support_email as reply-to.
// Stripe receipts stay off: they'd all come from "WILL BARNARD DEV".
import { query } from '../db/pool.js';
import { badRequest, misconfigured, HttpError } from '../lib/errors.js';
import { getSecret } from './secrets.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (cents, currency = 'usd') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format((cents || 0) / 100);

async function send(store, { to, subject, html }) {
  const key = await getSecret(store.id, 'resend_api_key');
  if (!key) throw misconfigured(`${store.name} has no Resend API key — add one on the store's Email settings tab`);
  if (!store.from_email) throw misconfigured(`${store.name} has no from address — set it on the Contact tab`);
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: store.from_name ? `${store.from_name} <${store.from_email}>` : store.from_email,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      ...(store.support_email ? { reply_to: store.support_email } : {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status === 429 || res.status >= 500 ? 503 : 400, `Resend: ${data.message || res.statusText}`);
  return data;
}

async function storeRow(storeId) {
  const { rows } = await query('SELECT * FROM stores WHERE id = $1', [storeId]);
  return rows[0];
}

async function policyFooter(store) {
  const { rows } = await query('SELECT * FROM store_policies WHERE store_id = $1', [store.id]);
  const p = rows[0];
  const lines = [];
  if (p) {
    lines.push(p.return_window_days
      ? `Returns accepted within ${p.return_window_days} days — ${esc(p.item_condition)}. ${p.return_shipping_paid_by === 'store' ? 'We cover return shipping.' : 'Return shipping is paid by the customer.'}`
      : 'All sales are final.');
    lines.push('Exchanges: we refund the original item and you place a new order.');
    if (p.final_sale_note) lines.push(esc(p.final_sale_note));
  }
  if (store.support_email) lines.push(`Questions? Just reply to this email or write to ${esc(store.support_email)}.`);
  return `<p style="color:#666;font-size:13px;line-height:1.5">${lines.join('<br>')}</p>`;
}

function layout(store, body, footer) {
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#222;max-width:560px;margin:0 auto;padding:24px">
<h2 style="margin:0 0 16px">${esc(store.name)}</h2>${body}<hr style="border:none;border-top:1px solid #eee;margin:24px 0">${footer}
<p style="color:#999;font-size:12px">— ${esc(store.from_name || store.name)}</p></body></html>`;
}

function address(ship) {
  if (!ship?.address) return '';
  const a = ship.address;
  return `${esc(ship.name)}<br>${esc(a.line1)}${a.line2 ? `<br>${esc(a.line2)}` : ''}<br>${esc(a.city)}, ${esc(a.state)} ${esc(a.postal_code)}`;
}

async function loadOrder(orderId) {
  const { rows: [o] } = await query('SELECT * FROM orders WHERE id = $1', [orderId]);
  const { rows: items } = await query('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id', [orderId]);
  return { o, items };
}

export async function sendOrderConfirmation(orderId) {
  const { o, items } = await loadOrder(orderId);
  if (!o || o.confirmation_sent_at || !o.email) return;
  const store = await storeRow(o.store_id);
  const rowsHtml = items.map((i) => `<tr><td style="padding:4px 0">${esc(i.title)} — ${esc(i.variant_title)} × ${i.qty}</td>
    <td style="text-align:right">${money(i.unit_price_cents * i.qty, o.currency)}</td></tr>`).join('');
  const line = (label, cents) => `<tr><td style="padding:2px 0;color:#666">${label}</td><td style="text-align:right;color:#666">${money(cents, o.currency)}</td></tr>`;
  const body = `<p>Thanks for your order! We'll email you tracking as soon as it ships.</p>
<p><strong>Order #${o.number}</strong></p>
<table style="width:100%;border-collapse:collapse">${rowsHtml}
${line('Subtotal', o.subtotal_cents)}${line('Shipping', o.shipping_cents)}${o.tax_cents ? line('Tax', o.tax_cents) : ''}
<tr><td style="padding-top:6px"><strong>Total</strong></td><td style="text-align:right;padding-top:6px"><strong>${money(o.total_cents, o.currency)}</strong></td></tr></table>
<p style="margin-top:16px"><strong>Shipping to</strong><br>${address(o.ship_to)}</p>`;
  await send(store, { to: o.email, subject: `Order #${o.number} confirmed — ${store.name}`, html: layout(store, body, await policyFooter(store)) });
  await query('UPDATE orders SET confirmation_sent_at = now() WHERE id = $1', [orderId]);
}

const TRACKING_URLS = {
  usps: (t) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(t)}`,
  ups: (t) => `https://www.ups.com/track?tracknum=${encodeURIComponent(t)}`,
  fedex: (t) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(t)}`,
};
export const trackingUrl = (carrier, t) => TRACKING_URLS[String(carrier).toLowerCase()]?.(t) || null;

export async function sendShipped(orderId) {
  const { o } = await loadOrder(orderId);
  if (!o || o.shipped_email_sent_at || !o.email) return;
  const { rows: [s] } = await query('SELECT * FROM shipments WHERE order_id = $1 ORDER BY shipped_at DESC LIMIT 1', [orderId]);
  const store = await storeRow(o.store_id);
  const url = trackingUrl(s.carrier, s.tracking);
  const body = `<p>Good news — order #${o.number} is on its way.</p>
<p><strong>${esc(s.carrier.toUpperCase())}</strong> tracking: ${url ? `<a href="${esc(url)}">${esc(s.tracking)}</a>` : esc(s.tracking)}</p>
<p><strong>Shipping to</strong><br>${address(o.ship_to)}</p>`;
  await send(store, { to: o.email, subject: `Order #${o.number} has shipped — ${store.name}`, html: layout(store, body, await policyFooter(store)) });
  await query('UPDATE orders SET shipped_email_sent_at = now() WHERE id = $1', [orderId]);
}

export async function sendTest(storeId, to) {
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw badRequest('Enter an address to send the test to');
  const store = await storeRow(storeId);
  return send(store, {
    to, subject: `Test email from ${store.name}`,
    html: layout(store, '<p>If you can read this, order emails for this store are set up correctly.</p>', await policyFooter(store)),
  });
}

// Disputes: tell every admin, through the affected store's key.
export async function notifyAdmins(storeId, subject, html) {
  const store = await storeRow(storeId);
  const { rows } = await query('SELECT email FROM admin_users');
  if (!rows.length) return;
  await send(store, { to: rows.map((r) => r.email), subject: `[${store.name}] ${subject}`, html: layout(store, html, '') });
}
