import pg from 'pg';
import { config } from '../config.js';

// BIGINT ids come back as strings by default; they fit comfortably in a JS number here.
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = new pg.Pool({ ...config.db, max: 10 });

export const query = (text, params) => pool.query(text, params);

// Run fn inside a transaction; fn receives a client with .query.
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
