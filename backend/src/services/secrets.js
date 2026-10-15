// Per-store integration keys, encrypted with AES-256-GCM under one app-wide
// SECRETS_KEY. Plaintext never goes back to the browser — only last4.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { misconfigured, badRequest } from '../lib/errors.js';

export const KINDS = ['resend_api_key'];

function key() {
  if (!config.secretsKey) {
    throw misconfigured('SECRETS_KEY is not set. Generate one on the admin System page, save it in your password manager, set it as a targeted env var on backend, and redeploy.');
  }
  const k = Buffer.from(config.secretsKey, 'base64');
  if (k.length !== 32) throw misconfigured('SECRETS_KEY must be 32 bytes, base64-encoded');
  return k;
}

export const secretsConfigured = () => {
  try { key(); return true; } catch { return false; }
};

// Tells apart "never set" from "set but wrong", so the System page can say
// which. A var that arrived quoted or truncated decodes to the wrong length.
export function secretsKeyStatus() {
  const raw = config.secretsKey;
  if (!raw) return { set: false, ok: false, reason: 'SECRETS_KEY is not set on the backend container.' };
  // base64 decoding ignores quotes and whitespace, so those don't break it.
  // A hex key does: 64 hex chars decode to 48 bytes, not 32.
  const bytes = Buffer.from(raw.trim(), 'base64').length;
  if (bytes === 32) return { set: true, ok: true, bytes };
  return {
    set: true,
    ok: false,
    bytes,
    reason: `SECRETS_KEY is set but decodes to ${bytes} bytes, not 32 (a hex key gives 48). Generate one with: openssl rand -base64 32`,
  };
}

export async function setSecret(storeId, kind, plaintext) {
  if (!KINDS.includes(kind)) throw badRequest(`Unknown secret kind: ${kind}`);
  const value = String(plaintext || '').trim();
  if (value.length < 8) throw badRequest('That key looks too short');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  // Bind ciphertext to its row so a key copied to another store/kind won't decrypt.
  cipher.setAAD(Buffer.from(`${storeId}:${kind}`));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  await query(
    `INSERT INTO store_secrets (store_id, kind, ciphertext, iv, auth_tag, last4)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (store_id, kind) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv,
       auth_tag = EXCLUDED.auth_tag, last4 = EXCLUDED.last4, updated_at = now()`,
    [storeId, kind, ciphertext, iv, cipher.getAuthTag(), value.slice(-4)],
  );
}

export async function getSecret(storeId, kind) {
  const { rows } = await query('SELECT * FROM store_secrets WHERE store_id = $1 AND kind = $2', [storeId, kind]);
  const r = rows[0];
  if (!r) return null;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), r.iv);
  decipher.setAAD(Buffer.from(`${storeId}:${kind}`));
  decipher.setAuthTag(r.auth_tag);
  return Buffer.concat([decipher.update(r.ciphertext), decipher.final()]).toString('utf8');
}

export async function describeSecrets(storeId) {
  const { rows } = await query('SELECT kind, last4, updated_at FROM store_secrets WHERE store_id = $1', [storeId]);
  return Object.fromEntries(rows.map((r) => [r.kind, { last4: r.last4, updatedAt: r.updated_at }]));
}

export async function deleteSecret(storeId, kind) {
  await query('DELETE FROM store_secrets WHERE store_id = $1 AND kind = $2', [storeId, kind]);
}
