import Stripe from 'stripe';
import { config } from '../config.js';
import { misconfigured } from '../lib/errors.js';

let client = null;
export function stripe() {
  if (!config.stripe.secretKey) throw misconfigured('STRIPE_SECRET_KEY is not set on backend');
  if (!client) client = new Stripe(config.stripe.secretKey, { apiVersion: config.stripe.apiVersion, maxNetworkRetries: 2 });
  return client;
}

export const stripeConfigured = () => Boolean(config.stripe.secretKey && config.stripe.publishableKey);
export const stripeMode = () => (config.stripe.secretKey.startsWith('sk_live_') ? 'live' : config.stripe.secretKey ? 'test' : 'off');

// Stripe's tax code for shipping charges.
export const SHIPPING_TAX_CODE = 'txcd_92010001';
