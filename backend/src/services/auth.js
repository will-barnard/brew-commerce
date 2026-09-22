// Self-contained admin auth (brew-auth is deprecated): signed-in state is a
// random token in an HttpOnly cookie, hashed at rest. First account becomes
// owner; invite-only after that. Shoppers never log in.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { query, tx } from '../db/pool.js';
import { badRequest, conflict, unauthorized, notFound } from '../lib/errors.js';

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;
const INVITE_DAYS = 7;

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(pw, stored) {
  const [, saltB64, keyB64] = stored.split('$');
  const key = await scrypt(pw, Buffer.from(saltB64, 'base64'), 64);
  const expected = Buffer.from(keyB64, 'base64');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

function validateCreds(email, password) {
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest('A valid email is required');
  if (!password || password.length < 10) throw badRequest('Password must be at least 10 characters');
  return String(email).trim().toLowerCase();
}

export async function needsSetup() {
  const { rows } = await query('SELECT 1 FROM admin_users LIMIT 1');
  return rows.length === 0;
}

async function createSession(userId) {
  const t = token();
  await query(
    `INSERT INTO admin_sessions (token_hash, admin_user_id, expires_at)
     VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`,
    [sha256(t), userId],
  );
  return { token: t, maxAgeMs: SESSION_DAYS * 86400e3 };
}

// Bootstrap: only succeeds while there are zero admin users. The advisory
// lock stops two simultaneous first-visits from both becoming owner.
export async function setup(email, password) {
  const normalized = validateCreds(email, password);
  const hash = await hashPassword(password);
  const user = await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(727275)');
    const { rows: any } = await c.query('SELECT 1 FROM admin_users LIMIT 1');
    if (any.length) throw conflict('Setup is already complete — sign in instead');
    const { rows } = await c.query(
      `INSERT INTO admin_users (email, password_hash, role) VALUES ($1, $2, 'owner') RETURNING id, email, role`,
      [normalized, hash],
    );
    return rows[0];
  });
  return { user, session: await createSession(user.id) };
}

export async function login(email, password) {
  const { rows } = await query('SELECT * FROM admin_users WHERE email = $1', [String(email || '').trim().toLowerCase()]);
  const u = rows[0];
  if (!u || !(await verifyPassword(String(password || ''), u.password_hash))) throw unauthorized('Wrong email or password');
  return { user: { id: u.id, email: u.email, role: u.role }, session: await createSession(u.id) };
}

export async function logout(t) {
  if (t) await query('DELETE FROM admin_sessions WHERE token_hash = $1', [sha256(t)]);
}

export async function userForToken(t) {
  if (!t) return null;
  const { rows } = await query(
    `SELECT u.id, u.email, u.role FROM admin_sessions s JOIN admin_users u ON u.id = s.admin_user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(t)],
  );
  return rows[0] || null;
}

export async function createInvite(email, invitedBy) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) throw badRequest('A valid email is required');
  const { rows: existing } = await query('SELECT 1 FROM admin_users WHERE email = $1', [normalized]);
  if (existing.length) throw conflict('That email already has an account');
  const t = token();
  await query(
    `INSERT INTO admin_invites (token_hash, email, invited_by, expires_at)
     VALUES ($1, $2, $3, now() + interval '${INVITE_DAYS} days')`,
    [sha256(t), normalized, invitedBy],
  );
  return { token: t, email: normalized };
}

export async function listInvites() {
  const { rows } = await query(
    `SELECT email, expires_at, used_at, created_at FROM admin_invites ORDER BY created_at DESC LIMIT 50`,
  );
  return rows;
}

export async function listUsers() {
  const { rows } = await query('SELECT id, email, role, created_at FROM admin_users ORDER BY id');
  return rows;
}

export async function acceptInvite(t, password) {
  const { rows } = await query(
    `SELECT * FROM admin_invites WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
    [sha256(String(t || ''))],
  );
  const inv = rows[0];
  if (!inv) throw notFound('This invite link is invalid or has expired');
  validateCreds(inv.email, password);
  const hash = await hashPassword(password);
  const user = await tx(async (c) => {
    await c.query('UPDATE admin_invites SET used_at = now() WHERE token_hash = $1', [inv.token_hash]);
    const { rows: u } = await c.query(
      `INSERT INTO admin_users (email, password_hash, role) VALUES ($1, $2, 'admin') RETURNING id, email, role`,
      [inv.email, hash],
    );
    return u[0];
  });
  return { user, session: await createSession(user.id) };
}

export async function sweepSessions() {
  await query('DELETE FROM admin_sessions WHERE expires_at < now()');
}
