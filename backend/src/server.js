import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './db/migrate.js';
import { pool } from './db/pool.js';
import { startJobs } from './services/jobs.js';

async function main() {
  // Postgres may still be finishing init even after its healthcheck passes; retry briefly.
  for (let i = 0; ; i++) {
    try { await migrate(); break; } catch (err) {
      if (i >= 10 || !/ECONNREFUSED|starting up|ENOTFOUND|timeout/i.test(err.message)) throw err;
      console.warn(`[boot] database not ready (${err.message}); retrying`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const server = createApp().listen(config.port, () => console.log(`[boot] brew-commerce API on :${config.port} (admin host ${config.adminHost})`));
  // Large image uploads: don't let Node's default timeout cut them off.
  server.requestTimeout = 0;
  server.headersTimeout = 65_000;
  startJobs();

  const shutdown = () => { server.close(() => pool.end().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 10_000).unref(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => { console.error('[boot] fatal', err); process.exit(1); });
