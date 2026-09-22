// brew-bucket is the durable copy, never on a path a shopper waits on.
// 503 = NAS asleep/off-LAN → retry later. 507 = quota → a human must act.
import { BrewBucket } from '../lib/brew-bucket.js';
import { config } from '../config.js';

let client = null;
export function bucket() {
  if (!config.brewBucket.url || !config.brewBucket.key) return null;
  if (!client) client = new BrewBucket({ baseUrl: config.brewBucket.url, apiKey: config.brewBucket.key });
  return client;
}

export const isTransient = (err) => !err.status || err.status === 503 || err.status >= 520 || err.status === 429;

export async function withRetry(fn, { attempts = 5, baseMs = 2000 } = {}) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch (err) {
      last = err;
      if (!isTransient(err)) throw err;
      await new Promise((r) => setTimeout(r, baseMs * 2 ** i));
    }
  }
  throw last;
}
