// Express 4 doesn't catch rejected promises; wrap every async handler.
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// JSON body parser, mounted per route — never globally, because the Stripe
// webhook needs the raw body and image uploads stream straight to disk.
import express from 'express';
export const json = express.json({ limit: '256kb' });

export function int(v, name, { min = -Infinity, max = Infinity, optional = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    throw Object.assign(new Error(`${name} is required`), { status: 400 });
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw Object.assign(new Error(`${name} must be an integer between ${min} and ${max}`), { status: 400 });
  }
  return n;
}

export function str(v, name, { max = 500, optional = false } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') {
    if (optional) return null;
    throw Object.assign(new Error(`${name} is required`), { status: 400 });
  }
  const s = String(v).trim();
  if (s.length > max) throw Object.assign(new Error(`${name} is too long (max ${max})`), { status: 400 });
  return s;
}

export const slugify = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 80);
