import { Router } from 'express';
import { ah } from '../../lib/http.js';
import { config } from '../../config.js';
import { query } from '../../db/pool.js';
import { secretsKeyStatus, generateKey } from '../../services/secrets.js';
import { stripeMode } from '../../services/stripe.js';
import { bucket } from '../../services/bucket.js';
import { runBackup, recordBackupError } from '../../services/backups.js';
import { archiveTestOrders } from '../../services/orders.js';

const r = Router();

r.get('/', ah(async (_req, res) => {
  const { rows: jobs } = await query('SELECT * FROM job_runs');
  const { rows: [img] } = await query('SELECT count(*)::int AS pending FROM product_images WHERE bucket_synced_at IS NULL');
  const status = secretsKeyStatus();
  res.json({
    adminHost: config.adminHost,
    secretsKey: { configured: status.ok, status, suggested: status.ok ? null : generateKey() },
    stripe: { mode: stripeMode(), webhookSecret: Boolean(config.stripe.webhookSecret), automaticTax: config.stripe.automaticTax, apiVersion: config.stripe.apiVersion },
    brewBucket: { configured: Boolean(bucket()), url: config.brewBucket.url || null, mediaBucket: config.brewBucket.mediaBucket, imagesPendingSync: img.pending },
    webhookUrl: `https://${config.adminHost}/api/webhooks/stripe`,
    jobs,
  });
}));

r.post('/backup', ah(async (_req, res) => {
  try { res.json(await runBackup()); } catch (err) { await recordBackupError(err); throw err; }
}));

r.post('/archive-test-orders', ah(async (_req, res) => res.json(await archiveTestOrders())));

export default r;
