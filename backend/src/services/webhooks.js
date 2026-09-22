// Stripe webhooks. Signature is verified on the raw body (the route mounts
// express.raw, and nothing upstream parses JSON). The event id goes into
// stripe_events in the same transaction as the handling, so a conflict means
// "already handled" and a failure rolls both back for Stripe to retry.
import { config } from '../config.js';
import { tx, query } from '../db/pool.js';
import { badRequest, misconfigured } from '../lib/errors.js';
import { stripe } from './stripe.js';
import * as orders from './orders.js';
import { notifyAdmins } from './email.js';

export async function handle(rawBody, signature) {
  if (!config.stripe.webhookSecret) throw misconfigured('STRIPE_WEBHOOK_SECRET is not set on backend');
  let event;
  try {
    event = stripe().webhooks.constructEvent(rawBody, signature, config.stripe.webhookSecret);
  } catch (err) {
    throw badRequest(`Webhook signature check failed: ${err.message}`);
  }

  const after = [];
  await tx(async (c) => {
    const { rowCount } = await c.query(
      'INSERT INTO stripe_events (event_id, type) VALUES ($1, $2) ON CONFLICT DO NOTHING', [event.id, event.type]);
    if (!rowCount) return; // replay
    const obj = event.data.object;
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const id = await orders.markPaid(c, obj);
        if (id) after.push(() => orders.afterPaid(id));
        break;
      }
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed':
        await orders.expireFromSession(c, obj);
        break;
      case 'charge.refunded':
        await orders.applyRefund(c, obj);
        break;
      case 'charge.dispute.created': {
        const id = await orders.applyDispute(c, obj);
        if (id) after.push(() => alertDispute(id, obj));
        break;
      }
      default:
        break; // subscribed to more than we handle; ignore
    }
  });
  for (const fn of after) await fn().catch((err) => console.warn(`[webhook] post-commit task failed: ${err.message}`));
  return { received: true };
}

async function alertDispute(orderId, dispute) {
  const { rows: [o] } = await query('SELECT store_id, number FROM orders WHERE id = $1', [orderId]);
  await notifyAdmins(o.store_id, `Dispute opened on order #${o.number}`,
    `<p>A customer opened a dispute (${dispute.reason || 'no reason given'}) for ${(dispute.amount / 100).toFixed(2)} ${String(dispute.currency).toUpperCase()}.</p>
     <p>Respond with evidence in the Stripe dashboard before the deadline.</p>`);
}
