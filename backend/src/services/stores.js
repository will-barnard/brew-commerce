import { query, tx } from '../db/pool.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { seedDefaultZones } from './shipping.js';

// Host lookups happen on every storefront request; cache briefly. Admin
// edits call invalidateHostCache() so changes show up immediately.
const hostCache = new Map();
const HOST_TTL_MS = 30_000;

export function invalidateHostCache() { hostCache.clear(); }

export async function storeForHost(hostname) {
  const hit = hostCache.get(hostname);
  if (hit && hit.at > Date.now() - HOST_TTL_MS) return hit.store;
  const { rows } = await query(
    `SELECT s.* FROM store_domains d JOIN stores s ON s.id = d.store_id WHERE d.hostname = $1`,
    [hostname],
  );
  const store = rows[0] || null;
  hostCache.set(hostname, { store, at: Date.now() });
  return store;
}

const EDITABLE = ['name', 'currency', 'descriptor_suffix', 'support_email', 'from_name', 'from_email',
  'ship_from_address', 'default_shipping_profile_id', 'active'];

function validate(fields) {
  if ('descriptor_suffix' in fields && fields.descriptor_suffix) {
    const s = String(fields.descriptor_suffix).toUpperCase().trim();
    // Stripe: latin chars, no < > \ ' " *; prefix + "* " + suffix must be ≤ 22.
    if (!/^[A-Z0-9 .,&-]{1,22}$/.test(s)) throw badRequest('Descriptor suffix: letters, numbers, spaces and . , & - only');
    fields.descriptor_suffix = s;
  }
  for (const f of ['support_email', 'from_email']) {
    if (fields[f] && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fields[f])) throw badRequest(`${f.replace('_', ' ')} is not a valid email`);
  }
  if ('currency' in fields) fields.currency = String(fields.currency || 'usd').toLowerCase();
  return fields;
}

export async function listStores() {
  const { rows } = await query(
    `SELECT s.*, COALESCE(array_agg(d.hostname ORDER BY d.id) FILTER (WHERE d.hostname IS NOT NULL), '{}') AS domains
     FROM stores s LEFT JOIN store_domains d ON d.store_id = s.id GROUP BY s.id ORDER BY s.id`,
  );
  return rows;
}

export async function getStore(id) {
  const { rows } = await query('SELECT * FROM stores WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Store not found');
  const { rows: domains } = await query('SELECT id, hostname FROM store_domains WHERE store_id = $1 ORDER BY id', [id]);
  return { ...rows[0], domains };
}

export async function createStore({ name, slug }) {
  if (!name) throw badRequest('Name is required');
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) throw badRequest('Slug: lowercase letters, numbers and dashes');
  try {
    return await tx(async (c) => {
      const { rows } = await c.query('INSERT INTO stores (name, slug) VALUES ($1, $2) RETURNING *', [name, slug]);
      const store = rows[0];
      await c.query('INSERT INTO store_policies (store_id) VALUES ($1)', [store.id]);
      await seedDefaultZones(c, store.id);
      return store;
    });
  } catch (err) {
    if (err.code === '23505') throw conflict('A store with that slug already exists');
    throw err;
  }
}

export async function updateStore(id, body) {
  const fields = validate(Object.fromEntries(Object.entries(body).filter(([k]) => EDITABLE.includes(k))));
  const keys = Object.keys(fields);
  if (!keys.length) return getStore(id);
  if (fields.default_shipping_profile_id) {
    const { rows } = await query('SELECT 1 FROM shipping_profiles WHERE id = $1 AND store_id = $2', [fields.default_shipping_profile_id, id]);
    if (!rows.length) throw badRequest('That shipping profile belongs to another store');
  }
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const vals = keys.map((k) => (k === 'ship_from_address' && fields[k] ? JSON.stringify(fields[k]) : fields[k] === '' ? null : fields[k]));
  const { rowCount } = await query(`UPDATE stores SET ${sets}, updated_at = now() WHERE id = $1`, [id, ...vals]);
  if (!rowCount) throw notFound('Store not found');
  invalidateHostCache();
  return getStore(id);
}

export async function addDomain(storeId, hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) throw badRequest('Enter a bare hostname like store.example.com');
  try {
    await query('INSERT INTO store_domains (store_id, hostname) VALUES ($1, $2)', [storeId, h]);
  } catch (err) {
    if (err.code === '23505') throw conflict('That hostname is already attached to a store');
    if (err.code === '23503') throw notFound('Store not found');
    throw err;
  }
  invalidateHostCache();
  return getStore(storeId);
}

export async function removeDomain(storeId, domainId) {
  await query('DELETE FROM store_domains WHERE id = $1 AND store_id = $2', [domainId, storeId]);
  invalidateHostCache();
  return getStore(storeId);
}

const POLICY_FIELDS = ['return_window_days', 'item_condition', 'return_shipping_paid_by', 'exchange_method',
  'final_sale_note', 'extra_md', 'shipping_policy_md', 'privacy_policy_md'];

export async function getPolicies(storeId) {
  const { rows } = await query('SELECT * FROM store_policies WHERE store_id = $1', [storeId]);
  return rows[0] || null;
}

export async function updatePolicies(storeId, body) {
  const f = Object.fromEntries(Object.entries(body).filter(([k]) => POLICY_FIELDS.includes(k)));
  if ('return_window_days' in f) {
    const n = Number(f.return_window_days);
    if (!Number.isInteger(n) || n < 0 || n > 365) throw badRequest('Return window must be 0–365 days');
    f.return_window_days = n;
  }
  const keys = Object.keys(f);
  if (keys.length) {
    await query(
      `UPDATE store_policies SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE store_id = $1`,
      [storeId, ...keys.map((k) => (f[k] === '' ? null : f[k]))],
    );
  }
  return getPolicies(storeId);
}

// Public view of a store for its own storefront.
export function publicStore(s) {
  return { name: s.name, slug: s.slug, currency: s.currency, supportEmail: s.support_email, active: s.active };
}
