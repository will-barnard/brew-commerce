import { query, tx } from '../db/pool.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { slugify } from '../lib/http.js';
import { assertSectionInStore, publicSections } from './sections.js';

export const variantTitle = (v) => Object.values(v.options || {}).filter(Boolean).join(' / ') || 'Default';

async function imagesFor(productIds) {
  if (!productIds.length) return [];
  const { rows } = await query(
    'SELECT id, product_id, cached_path, alt, sort, bucket_synced_at FROM product_images WHERE product_id = ANY($1::bigint[]) ORDER BY sort, id',
    [productIds],
  );
  return rows.map((r) => ({ ...r, url: `/media/${r.cached_path}` }));
}

async function variantsFor(productIds, { includeArchived = false } = {}) {
  if (!productIds.length) return [];
  const { rows } = await query(
    `SELECT * FROM variants WHERE product_id = ANY($1::bigint[]) ${includeArchived ? '' : 'AND NOT archived'} ORDER BY sort, id`,
    [productIds],
  );
  return rows;
}

// ── Admin ────────────────────────────────────────────────────────────────
export async function listProducts(storeId) {
  const { rows } = await query(
    `SELECT p.*, sp.name AS shipping_profile_name, ss.title AS section_title,
       (SELECT COALESCE(sum(stock_on_hand), 0)::int FROM variants v WHERE v.product_id = p.id AND NOT v.archived) AS stock,
       (SELECT count(*)::int FROM variants v WHERE v.product_id = p.id AND NOT v.archived) AS variant_count,
       (SELECT cached_path FROM product_images i WHERE i.product_id = p.id ORDER BY sort, id LIMIT 1) AS thumb
     FROM products p LEFT JOIN shipping_profiles sp ON sp.id = p.shipping_profile_id
       LEFT JOIN store_sections ss ON ss.id = p.section_id
     WHERE p.store_id = $1 ORDER BY ss.sort NULLS LAST, ss.id, p.sort, p.id`, [storeId]);
  return rows.map((r) => ({ ...r, thumb: r.thumb ? `/media/${r.thumb}` : null }));
}

export async function getProduct(id) {
  const { rows } = await query('SELECT * FROM products WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Product not found');
  const [variants, images] = await Promise.all([variantsFor([id]), imagesFor([id])]);
  return { ...rows[0], variants, images };
}

const PRODUCT_FIELDS = ['title', 'slug', 'description', 'status', 'option_names', 'shipping_profile_id', 'section_id', 'tax_code', 'sort'];

async function assertProfileInStore(profileId, storeId) {
  if (!profileId) return;
  const { rows } = await query('SELECT 1 FROM shipping_profiles WHERE id = $1 AND store_id = $2', [profileId, storeId]);
  if (!rows.length) throw badRequest('That shipping profile belongs to another store');
}

export async function createProduct(storeId, body) {
  const title = String(body.title || '').trim();
  if (!title) throw badRequest('Title is required');
  const slug = body.slug ? slugify(body.slug) : slugify(title);
  await assertProfileInStore(body.shipping_profile_id, storeId);
  await assertSectionInStore(body.section_id, storeId);
  try {
    const { rows } = await query(
      `INSERT INTO products (store_id, title, slug, description, option_names, shipping_profile_id, section_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [storeId, title, slug, body.description || '', body.option_names || ['Size'], body.shipping_profile_id || null, body.section_id || null],
    );
    return getProduct(rows[0].id);
  } catch (err) {
    if (err.code === '23505') throw conflict('Another product in this store already uses that URL slug');
    throw err;
  }
}

export async function updateProduct(id, body) {
  const current = await getProduct(id);
  const f = Object.fromEntries(Object.entries(body).filter(([k]) => PRODUCT_FIELDS.includes(k)));
  if ('slug' in f) f.slug = slugify(f.slug);
  if ('status' in f && !['draft', 'active', 'archived'].includes(f.status)) throw badRequest('Unknown status');
  if ('shipping_profile_id' in f) await assertProfileInStore(f.shipping_profile_id, current.store_id);
  if ('section_id' in f) await assertSectionInStore(f.section_id, current.store_id);
  if (f.status === 'active' && !current.variants.length) throw badRequest('Add at least one variant before activating');
  const keys = Object.keys(f);
  if (!keys.length) return current;
  try {
    await query(`UPDATE products SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
      [id, ...keys.map((k) => (f[k] === '' ? null : f[k]))]);
  } catch (err) {
    if (err.code === '23505') throw conflict('Another product in this store already uses that URL slug');
    throw err;
  }
  return getProduct(id);
}

export async function applyProfile(storeId, productIds, profileId) {
  await assertProfileInStore(profileId, storeId);
  const { rowCount } = await query(
    'UPDATE products SET shipping_profile_id = $3, updated_at = now() WHERE store_id = $1 AND id = ANY($2::bigint[])',
    [storeId, productIds, profileId || null],
  );
  return { updated: rowCount };
}

export async function applySection(storeId, productIds, sectionId) {
  await assertSectionInStore(sectionId, storeId);
  const { rowCount } = await query(
    'UPDATE products SET section_id = $3, updated_at = now() WHERE store_id = $1 AND id = ANY($2::bigint[])',
    [storeId, productIds, sectionId || null],
  );
  return { updated: rowCount };
}

function cleanVariant(body) {
  const price = Number(body.price_cents);
  if (!Number.isInteger(price) || price < 0) throw badRequest('Price must be whole cents');
  const options = typeof body.options === 'object' && body.options ? body.options : {};
  return {
    sku: body.sku ? String(body.sku).trim() : null,
    options,
    price_cents: price,
    weight_oz: body.weight_oz === '' || body.weight_oz == null ? null : Number(body.weight_oz),
    sort: Number.isInteger(body.sort) ? body.sort : 0,
  };
}

// New variants start at zero stock; opening stock is a 'restock' movement
// so the ledger always explains the number on hand.
export async function createVariant(productId, body, adminUserId) {
  const v = cleanVariant(body);
  const opening = Math.max(0, Number(body.stock_on_hand) || 0);
  return tx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO variants (product_id, sku, options, price_cents, weight_oz, sort)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [productId, v.sku, JSON.stringify(v.options), v.price_cents, v.weight_oz, v.sort]);
    let variant = rows[0];
    if (opening) {
      await c.query(`INSERT INTO inventory_movements (variant_id, delta, reason, note, admin_user_id) VALUES ($1, $2, 'restock', 'Opening stock', $3)`,
        [variant.id, opening, adminUserId]);
      ({ rows: [variant] } = await c.query('UPDATE variants SET stock_on_hand = $2 WHERE id = $1 RETURNING *', [variant.id, opening]));
    }
    return variant;
  });
}

export async function updateVariant(id, body) {
  const v = cleanVariant(body);
  const { rows } = await query(
    `UPDATE variants SET sku = $2, options = $3, price_cents = $4, weight_oz = $5, sort = $6 WHERE id = $1 RETURNING *`,
    [id, v.sku, JSON.stringify(v.options), v.price_cents, v.weight_oz, v.sort]);
  if (!rows[0]) throw notFound('Variant not found');
  return rows[0];
}

// Archive rather than delete: past order_items still point at it.
export async function archiveVariant(id) {
  await query('UPDATE variants SET archived = true WHERE id = $1', [id]);
}

export async function variantStoreId(variantId) {
  const { rows } = await query('SELECT p.store_id, p.id AS product_id FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = $1', [variantId]);
  if (!rows[0]) throw notFound('Variant not found');
  return rows[0];
}

export async function productStoreId(productId) {
  const { rows } = await query('SELECT store_id FROM products WHERE id = $1', [productId]);
  if (!rows[0]) throw notFound('Product not found');
  return rows[0].store_id;
}

// ── Storefront ───────────────────────────────────────────────────────────
function publicProduct(p, variants, images) {
  return {
    slug: p.slug,
    title: p.title,
    description: p.description,
    optionNames: p.option_names,
    images: images.filter((i) => i.product_id === p.id).map((i) => ({ url: i.url, alt: i.alt || p.title })),
    variants: variants.filter((v) => v.product_id === p.id).map((v) => ({
      id: v.id,
      title: variantTitle(v),
      options: v.options,
      priceCents: v.price_cents,
      // Exact counts aren't the shopper's business; cap it for the qty picker.
      available: Math.max(0, Math.min(v.stock_on_hand, 20)),
    })),
  };
}

export async function publicProducts(storeId) {
  const { rows } = await query(`SELECT * FROM products WHERE store_id = $1 AND status = 'active' ORDER BY sort, id`, [storeId]);
  const ids = rows.map((r) => r.id);
  const [variants, images] = await Promise.all([variantsFor(ids), imagesFor(ids)]);
  return rows.map((p) => publicProduct(p, variants, images));
}

export async function publicProductBySlug(storeId, slug) {
  const { rows } = await query(`SELECT * FROM products WHERE store_id = $1 AND slug = $2 AND status = 'active'`, [storeId, slug]);
  if (!rows[0]) throw notFound('Product not found');
  const [variants, images] = await Promise.all([variantsFor([rows[0].id]), imagesFor([rows[0].id])]);
  return publicProduct(rows[0], variants, images);
}

// Home page: the store's sections in order, each with its active products.
// Sections with nothing active are left out so an empty heading never shows.
// Unsectioned products come last as a group with no heading (title: null).
export async function publicHome(storeId) {
  const [sections, products] = await Promise.all([publicSections(storeId), (async () => {
    const { rows } = await query(`SELECT * FROM products WHERE store_id = $1 AND status = 'active' ORDER BY sort, id`, [storeId]);
    const ids = rows.map((r) => r.id);
    const [variants, images] = await Promise.all([variantsFor(ids), imagesFor(ids)]);
    return rows.map((p) => ({ sectionId: p.section_id, product: publicProduct(p, variants, images) }));
  })()]);
  const inSection = (id) => products.filter((x) => String(x.sectionId) === String(id)).map((x) => x.product);
  const groups = sections
    .map((s) => ({ id: s.id, title: s.title, intro: s.intro, products: inSection(s.id) }))
    .filter((g) => g.products.length);
  const loose = products.filter((x) => x.sectionId == null).map((x) => x.product);
  if (loose.length) groups.push({ id: null, title: null, intro: null, products: loose });
  return { sections: groups };
}
