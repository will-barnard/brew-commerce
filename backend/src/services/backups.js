// Nightly pg_dump → brew-bucket backups/store/db-YYYY-MM-DD.sql.gz.
// The backups bucket's 90-day retention does the cleanup. A 503 means the
// NAS is asleep: retry with backoff, never alert on it.
import { spawn } from 'node:child_process';
import { createGzip } from 'node:zlib';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { bucket, withRetry } from './bucket.js';

function dumpStream() {
  const child = spawn('pg_dump', ['--no-owner', '--no-privileges', '-h', config.db.host, '-p', String(config.db.port),
    '-U', config.db.user, config.db.database], { env: { ...process.env, PGPASSWORD: config.db.password } });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump exited ${code}: ${stderr.trim()}`))));
  });
  return { stream: child.stdout.pipe(createGzip()), done };
}

export async function runBackup() {
  const bb = bucket();
  if (!bb) throw Object.assign(new Error('BREW_BUCKET_URL / BREW_BUCKET_KEY not set — backups are off'), { status: 503, code: 'misconfigured' });
  const stamp = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in TZ
  const key = `store/db-${stamp}.sql.gz`;
  await withRetry(async () => {
    // Fresh dump each attempt; a stream can't be replayed. No content-length
    // is known, so the client streams it chunked.
    const { stream, done } = dumpStream();
    await Promise.all([bb.put(config.brewBucket.backupBucket, key, stream, { contentType: 'application/gzip' }), done]);
  }, { attempts: 6, baseMs: Number(process.env.BACKUP_RETRY_BASE_MS || 60_000) });
  await query(`INSERT INTO job_runs (name, last_ok_at, last_error) VALUES ('backup', now(), NULL)
               ON CONFLICT (name) DO UPDATE SET last_ok_at = now(), last_error = NULL, updated_at = now()`);
  return { key };
}

export async function backupDueToday() {
  const now = new Date();
  if (now.getHours() < config.backupHour) return false;
  const { rows } = await query(`SELECT last_ok_at FROM job_runs WHERE name = 'backup'`);
  const last = rows[0]?.last_ok_at;
  return !last || new Date(last).toLocaleDateString('en-CA') !== now.toLocaleDateString('en-CA');
}

export async function recordBackupError(err) {
  await query(`INSERT INTO job_runs (name, last_error) VALUES ('backup', $1)
               ON CONFLICT (name) DO UPDATE SET last_error = $1, updated_at = now()`, [String(err.message).slice(0, 500)]);
}
