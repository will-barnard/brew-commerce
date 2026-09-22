// Zones (groups of US states) × reusable profiles → one Standard rate each.
// Mixed carts: within a profile, first-item price once + additional-item
// price per extra unit; across profiles, sum. No rate for the zone = no sale.
import { query, tx } from '../db/pool.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';

export const US_STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
  'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
  'VA','WA','WV','WI','WY'];
export const MILITARY = ['AA', 'AE', 'AP'];
const VALID = new Set([...US_STATES, ...MILITARY]);

export async function seedDefaultZones(c, storeId) {
  const contiguous = US_STATES.filter((s) => s !== 'AK' && s !== 'HI');
  const zones = [['Contiguous US', contiguous], ['Alaska & Hawaii', ['AK', 'HI']], ['Military (AA/AE/AP)', MILITARY]];
  for (const [i, [name, states]] of zones.entries()) {
    await c.query('INSERT INTO shipping_zones (store_id, name, states, sort) VALUES ($1, $2, $3, $4)', [storeId, name, states, i]);
  }
  const { rows } = await c.query(`INSERT INTO shipping_profiles (store_id, name) VALUES ($1, 'Shirts') RETURNING id`, [storeId]);
  await c.query('UPDATE stores SET default_shipping_profile_id = $2 WHERE id = $1', [storeId, rows[0].id]);
}

export async function getShipping(storeId) {
  const [{ rows: zones }, { rows: profiles }, { rows: rates }, { rows: [store] }] = await Promise.all([
    query('SELECT * FROM shipping_zones WHERE store_id = $1 ORDER BY sort, id', [storeId]),
    query(`SELECT p.*, (SELECT count(*)::int FROM products WHERE shipping_profile_id = p.id) AS product_count
           FROM shipping_profiles p WHERE store_id = $1 ORDER BY id`, [storeId]),
    query(`SELECT r.* FROM shipping_profile_rates r JOIN shipping_profiles p ON p.id = r.profile_id WHERE p.store_id = $1`, [storeId]),
    query('SELECT default_shipping_profile_id FROM stores WHERE id = $1', [storeId]),
  ]);
  const unzoned = [...VALID].filter((s) => !zones.some((z) => z.states.includes(s)));
  return {
    zones, unzoned,
    defaultProfileId: store?.default_shipping_profile_id || null,
    profiles: profiles.map((p) => ({ ...p, rates: rates.filter((r) => r.profile_id === p.id) })),
  };
}

function cleanStates(states) {
  if (!Array.isArray(states)) throw badRequest('states must be a list of state codes');
  const up = [...new Set(states.map((s) => String(s).trim().toUpperCase()))];
  const bad = up.filter((s) => !VALID.has(s));
  if (bad.length) throw badRequest(`Not US state codes: ${bad.join(', ')} (territories aren't supported while checkout is US-only)`);
  return up;
}

// Each state belongs to at most one zone per store.
async function assertNoOverlap(c, storeId, states, exceptZoneId) {
  const { rows } = await c.query(
    `SELECT name, array(SELECT unnest(states) INTERSECT SELECT unnest($2::text[])) AS clash
     FROM shipping_zones WHERE store_id = $1 AND id <> COALESCE($3, 0)`,
    [storeId, states, exceptZoneId || null],
  );
  const clashes = rows.filter((r) => r.clash.length);
  if (clashes.length) {
    throw conflict(`Already in another zone: ${clashes.map((r) => `${r.clash.join(', ')} (${r.name})`).join('; ')}`);
  }
}

export async function createZone(storeId, { name, states }) {
  if (!name) throw badRequest('Zone name is required');
  const s = cleanStates(states || []);
  return tx(async (c) => {
    await c.query('SELECT id FROM stores WHERE id = $1 FOR UPDATE', [storeId]);
    await assertNoOverlap(c, storeId, s);
    const { rows } = await c.query(
      `INSERT INTO shipping_zones (store_id, name, states, sort)
       VALUES ($1, $2, $3, (SELECT COALESCE(max(sort), 0) + 1 FROM shipping_zones WHERE store_id = $1)) RETURNING *`,
      [storeId, name, s],
    );
    return rows[0];
  });
}

export async function updateZone(storeId, zoneId, { name, states }) {
  return tx(async (c) => {
    await c.query('SELECT id FROM stores WHERE id = $1 FOR UPDATE', [storeId]);
    const s = states ? cleanStates(states) : null;
    if (s) await assertNoOverlap(c, storeId, s, zoneId);
    const { rows } = await c.query(
      `UPDATE shipping_zones SET name = COALESCE($3, name), states = COALESCE($4, states)
       WHERE id = $1 AND store_id = $2 RETURNING *`,
      [zoneId, storeId, name || null, s],
    );
    if (!rows[0]) throw notFound('Zone not found');
    return rows[0];
  });
}

export async function deleteZone(storeId, zoneId) {
  await query('DELETE FROM shipping_zones WHERE id = $1 AND store_id = $2', [zoneId, storeId]);
}

export async function createProfile(storeId, { name }) {
  if (!name) throw badRequest('Profile name is required');
  try {
    const { rows } = await query('INSERT INTO shipping_profiles (store_id, name) VALUES ($1, $2) RETURNING *', [storeId, name]);
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw conflict('A profile with that name already exists');
    throw err;
  }
}

export async function renameProfile(storeId, profileId, { name }) {
  const { rows } = await query('UPDATE shipping_profiles SET name = $3 WHERE id = $1 AND store_id = $2 RETURNING *', [profileId, storeId, name]);
  if (!rows[0]) throw notFound('Profile not found');
  return rows[0];
}

export async function deleteProfile(storeId, profileId) {
  await query('DELETE FROM shipping_profiles WHERE id = $1 AND store_id = $2', [profileId, storeId]);
}

export async function setRate(storeId, profileId, zoneId, body) {
  const cents = (v, n) => {
    const x = Number(v);
    if (!Number.isInteger(x) || x < 0 || x > 100000) throw badRequest(`${n} must be whole cents`);
    return x;
  };
  const days = (v) => (v === '' || v == null ? null : Math.max(1, Math.round(Number(v))) || null);
  const { rows: ok } = await query(
    `SELECT 1 FROM shipping_profiles p JOIN shipping_zones z ON z.store_id = p.store_id
     WHERE p.id = $1 AND z.id = $2 AND p.store_id = $3`, [profileId, zoneId, storeId]);
  if (!ok.length) throw notFound('Profile or zone not found in this store');
  const { rows } = await query(
    `INSERT INTO shipping_profile_rates (profile_id, zone_id, first_item_cents, additional_item_cents, delivery_min_days, delivery_max_days)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (profile_id, zone_id) DO UPDATE SET first_item_cents = EXCLUDED.first_item_cents,
       additional_item_cents = EXCLUDED.additional_item_cents, delivery_min_days = EXCLUDED.delivery_min_days,
       delivery_max_days = EXCLUDED.delivery_max_days
     RETURNING *`,
    [profileId, zoneId, cents(body.first_item_cents, 'First item'), cents(body.additional_item_cents, 'Additional item'),
      days(body.delivery_min_days), days(body.delivery_max_days)],
  );
  return rows[0];
}

export async function deleteRate(storeId, profileId, zoneId) {
  await query(
    `DELETE FROM shipping_profile_rates r USING shipping_profiles p
     WHERE r.profile_id = p.id AND p.store_id = $3 AND r.profile_id = $1 AND r.zone_id = $2`,
    [profileId, zoneId, storeId],
  );
}

/**
 * Price shipping for a cart.
 * @param items [{ profileId, qty }] — profileId already resolved (product's or store default)
 * @returns { ok: true, cents, zoneId, minDays, maxDays } | { ok: false, message }
 */
export async function quote(storeId, state, items) {
  const st = String(state || '').toUpperCase();
  const { rows: zones } = await query('SELECT id, name FROM shipping_zones WHERE store_id = $1 AND $2 = ANY(states)', [storeId, st]);
  const zone = zones[0];
  if (!zone) return { ok: false, message: "Sorry — we don't ship there yet." };
  if (items.some((i) => !i.profileId)) return { ok: false, message: "Sorry — we can't ship one of these items yet." };

  const units = new Map();
  for (const i of items) units.set(i.profileId, (units.get(i.profileId) || 0) + i.qty);
  const { rows: rates } = await query(
    'SELECT * FROM shipping_profile_rates WHERE zone_id = $1 AND profile_id = ANY($2::bigint[])',
    [zone.id, [...units.keys()]],
  );
  let cents = 0; let minDays = null; let maxDays = null;
  for (const [profileId, n] of units) {
    const r = rates.find((x) => x.profile_id === profileId);
    if (!r) return { ok: false, message: "Sorry — we don't ship there yet." };
    cents += r.first_item_cents + (n - 1) * r.additional_item_cents;
    if (r.delivery_min_days) minDays = Math.max(minDays || 0, r.delivery_min_days);
    if (r.delivery_max_days) maxDays = Math.max(maxDays || 0, r.delivery_max_days);
  }
  return { ok: true, cents, zoneId: zone.id, zoneName: zone.name, minDays, maxDays };
}
