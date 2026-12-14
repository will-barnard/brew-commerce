// Storefront sections — per-store product groups with a heading and intro.
import { query, tx } from '../db/pool.js';
import { badRequest, notFound } from '../lib/errors.js';

function clean(body, { partial = false } = {}) {
  const out = {};
  if (!partial || 'title' in body) {
    const title = String(body.title ?? '').trim();
    if (!title) throw badRequest('Section title is required');
    if (title.length > 80) throw badRequest('Section title is too long (max 80)');
    out.title = title;
  }
  if (!partial || 'intro' in body) {
    // Plain text; the storefront keeps line breaks. No markdown, same as policies.
    const intro = String(body.intro ?? '').trim();
    if (intro.length > 2000) throw badRequest('Section intro is too long (max 2000)');
    out.intro = intro;
  }
  return out;
}

export async function listSections(storeId) {
  const { rows } = await query(
    `SELECT s.*, (SELECT count(*)::int FROM products p WHERE p.section_id = s.id AND p.status <> 'archived') AS product_count
     FROM store_sections s WHERE s.store_id = $1 ORDER BY s.sort, s.id`, [storeId]);
  return rows;
}

export async function createSection(storeId, body) {
  const f = clean(body);
  // New sections go to the bottom.
  const { rows } = await query(
    `INSERT INTO store_sections (store_id, title, intro, sort)
     VALUES ($1, $2, $3, (SELECT COALESCE(max(sort) + 1, 0) FROM store_sections WHERE store_id = $1))
     RETURNING *`, [storeId, f.title, f.intro]);
  return rows[0];
}

export async function updateSection(storeId, id, body) {
  const f = clean(body, { partial: true });
  const keys = Object.keys(f);
  if (!keys.length) throw badRequest('Nothing to update');
  const { rows } = await query(
    `UPDATE store_sections SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = now()
     WHERE id = $1 AND store_id = $2 RETURNING *`, [id, storeId, ...keys.map((k) => f[k])]);
  if (!rows[0]) throw notFound('Section not found');
  return rows[0];
}

// Products in it fall back to the unsectioned group (FK is ON DELETE SET NULL).
export async function deleteSection(storeId, id) {
  const { rowCount } = await query('DELETE FROM store_sections WHERE id = $1 AND store_id = $2', [id, storeId]);
  if (!rowCount) throw notFound('Section not found');
}

// ids = the store's sections in their new order. Must be the full set, so a
// stale admin tab can't silently leave two sections sharing a position.
export async function reorderSections(storeId, ids) {
  return tx(async (c) => {
    const { rows } = await c.query('SELECT id FROM store_sections WHERE store_id = $1', [storeId]);
    const have = new Set(rows.map((r) => String(r.id)));
    if (ids.length !== have.size || !ids.every((id) => have.has(String(id)))) {
      throw badRequest('Section list is out of date — reload and try again');
    }
    for (const [i, id] of ids.entries()) {
      await c.query('UPDATE store_sections SET sort = $2, updated_at = now() WHERE id = $1', [id, i]);
    }
    return { ok: true };
  });
}

export async function assertSectionInStore(sectionId, storeId) {
  if (!sectionId) return;
  const { rows } = await query('SELECT 1 FROM store_sections WHERE id = $1 AND store_id = $2', [sectionId, storeId]);
  if (!rows.length) throw badRequest('That section belongs to another store');
}

export async function publicSections(storeId) {
  const { rows } = await query('SELECT id, title, intro FROM store_sections WHERE store_id = $1 ORDER BY sort, id', [storeId]);
  return rows;
}
