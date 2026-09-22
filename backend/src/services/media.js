// Product images: a local copy on the store-media volume (what shoppers and
// Stripe fetch, at /media/… on the store's own domain) plus a durable copy in
// the commerce-media bucket. If the local file is missing (volume rebuilt),
// it's fetched from brew-bucket once and cached again.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform, Readable } from 'node:stream';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { badRequest, notFound, HttpError } from '../lib/errors.js';
import { bucket } from './bucket.js';

const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
const MAX_BYTES = 20 * 1024 * 1024;

function limit(max) {
  let n = 0;
  return new Transform({
    transform(chunk, _enc, cb) {
      n += chunk.length;
      if (n > max) return cb(new HttpError(413, `Image is larger than ${max / 1024 / 1024} MB`));
      cb(null, chunk);
    },
  });
}

// Streams the request body to disk — nothing buffered in memory.
export async function uploadImage(req, productId, storeSlug, alt = '') {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = TYPES[type];
  if (!ext) throw badRequest(`Unsupported image type "${type}". Use JPEG, PNG, WebP, GIF or AVIF.`);
  const name = `${crypto.randomUUID()}.${ext}`;
  const rel = path.posix.join(storeSlug, name);
  const abs = path.join(config.mediaDir, rel);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  try {
    await pipeline(req, limit(MAX_BYTES), fs.createWriteStream(abs));
  } catch (err) {
    await fsp.rm(abs, { force: true });
    throw err;
  }
  const { rows } = await query(
    `INSERT INTO product_images (product_id, bucket_key, cached_path, content_type, alt, sort)
     VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(max(sort), -1) + 1 FROM product_images WHERE product_id = $1)) RETURNING *`,
    [productId, `store/${rel}`, rel, type, alt]);
  const image = rows[0];
  // Fire and forget: a sleeping NAS must not fail the upload. jobs.js retries.
  syncImage(image).catch((err) => console.warn(`[media] bucket sync deferred for image ${image.id}: ${err.message}`));
  return { ...image, url: `/media/${rel}` };
}

export async function syncImage(image) {
  const bb = bucket();
  if (!bb) return false;
  await bb.putFile(config.brewBucket.mediaBucket, image.bucket_key, path.join(config.mediaDir, image.cached_path), { contentType: image.content_type });
  await query('UPDATE product_images SET bucket_synced_at = now() WHERE id = $1', [image.id]);
  return true;
}

export async function syncPendingImages() {
  if (!bucket()) return;
  const { rows } = await query('SELECT * FROM product_images WHERE bucket_synced_at IS NULL ORDER BY id LIMIT 50');
  for (const img of rows) {
    try { await syncImage(img); } catch (err) {
      if (err.status === 507) console.error('[media] brew-bucket quota exceeded — raise the commerce-media quota');
      else console.warn(`[media] sync still pending for image ${img.id}: ${err.message}`);
      break; // NAS is likely asleep; try the rest next round
    }
  }
}

export async function deleteImage(imageId) {
  const { rows } = await query('DELETE FROM product_images WHERE id = $1 RETURNING *', [imageId]);
  if (!rows[0]) throw notFound('Image not found');
  await fsp.rm(path.join(config.mediaDir, rows[0].cached_path), { force: true });
  const bb = bucket();
  if (bb && rows[0].bucket_synced_at) {
    bb.delete(config.brewBucket.mediaBucket, rows[0].bucket_key).catch((err) =>
      console.warn(`[media] couldn't delete ${rows[0].bucket_key} from brew-bucket: ${err.message}`));
  }
}

export async function reorderImages(productId, ids) {
  for (const [i, id] of ids.entries()) {
    await query('UPDATE product_images SET sort = $3 WHERE id = $1 AND product_id = $2', [id, productId, i]);
  }
}

export async function imageProductId(imageId) {
  const { rows } = await query('SELECT product_id FROM product_images WHERE id = $1', [imageId]);
  if (!rows[0]) throw notFound('Image not found');
  return rows[0].product_id;
}

// GET /media/<store-slug>/<file>. Only serves files that belong to a known image.
export async function serve(req, res) {
  const rel = path.posix.normalize(decodeURIComponent(req.params[0] || ''));
  if (rel.startsWith('..') || rel.includes('\0')) throw notFound();
  const { rows } = await query('SELECT * FROM product_images WHERE cached_path = $1', [rel]);
  const img = rows[0];
  if (!img) throw notFound();
  const abs = path.join(config.mediaDir, rel);
  if (!fs.existsSync(abs)) {
    const bb = bucket();
    if (!bb || !img.bucket_synced_at) throw notFound('Image file is missing');
    const upstream = await bb.get(config.brewBucket.mediaBucket, img.bucket_key); // throws 503 if NAS asleep
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.${process.pid}.tmp`;
    await pipeline(Readable.fromWeb(upstream.body), fs.createWriteStream(tmp));
    await fsp.rename(tmp, abs);
  }
  res.setHeader('Content-Type', img.content_type);
  // Filenames are random UUIDs and never reused, so cache forever.
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  await pipeline(fs.createReadStream(abs), res);
}
