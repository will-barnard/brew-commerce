// In-process scheduler. Beachhead keeps this app out of auto-pause
// (always_on_services: [backend]) so these keep running.
import { sweepExpired, reconcile } from './orders.js';
import { syncPendingImages } from './media.js';
import { backupDueToday, runBackup, recordBackupError } from './backups.js';
import { sweepSessions } from './auth.js';
import { stripeConfigured } from './stripe.js';
import { bucket } from './bucket.js';

const running = new Set();
function every(name, ms, fn, { runNow = false } = {}) {
  const run = async () => {
    if (running.has(name)) return; // previous run still going (e.g. NAS retry backoff)
    running.add(name);
    try { await fn(); } catch (err) { console.warn(`[jobs] ${name}: ${err.message}`); } finally { running.delete(name); }
  };
  if (runNow) setTimeout(run, 5_000);
  return setInterval(run, ms).unref();
}

export function startJobs() {
  if (stripeConfigured()) {
    every('sweep-expired', 60_000, sweepExpired);
    every('reconcile', 60 * 60_000, reconcile, { runNow: true });
  } else {
    console.warn('[jobs] Stripe keys not set — checkout sweeps and reconciliation are off');
  }
  every('media-sync', 10 * 60_000, syncPendingImages, { runNow: true });
  every('session-sweep', 6 * 60 * 60_000, sweepSessions);
  if (bucket()) {
    every('backup', 15 * 60_000, async () => {
      if (!(await backupDueToday())) return;
      try {
        const { key } = await runBackup();
        console.log(`[backup] wrote ${key}`);
      } catch (err) {
        await recordBackupError(err);
        throw err;
      }
    });
  } else {
    console.warn('[jobs] BREW_BUCKET_URL/KEY not set — nightly backups and durable image copies are off');
  }
}
