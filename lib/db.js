/* ═══════════════════════════════════════════════════════════
   Database
   Postgres (Neon, from Vercel's Storage tab). Tables are created on first
   use. Local development and tests use a temporary in-process Postgres
   instead (scripts/local-db.js).

   A db has query(sql, params) → rows, and tx(fn), which runs fn(query)
   in a transaction.
   ═══════════════════════════════════════════════════════════ */

import pg from 'pg';
import { ConfigError } from './http.js';
import { SCHEMA, VERSION } from './schema.js';

pg.types.setTypeParser(20, Number); // bigint ids fit safely in a JS number

function connect(connectionString) {
  const pool = new pg.Pool({ connectionString, max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000 });
  pool.on('error', err => console.error('[db] idle connection error', err.message));
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async tx(fn) {
      const client = await pool.connect();
      let broken;
      try {
        await client.query('BEGIN');
        const result = await fn(async (sql, params) => (await client.query(sql, params)).rows);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(e => { broken = e; });
        throw err;
      } finally {
        client.release(broken);
      }
    },
  };
}

async function installedVersion(query) {
  const [{ exists }] = await query('SELECT to_regclass(\'onboard_settings\') IS NOT NULL AS exists');
  if (!exists) return 0;
  const [row] = await query('SELECT value FROM onboard_settings WHERE key = \'schema\'');
  return Number(row?.value || 1);
}

/** Create the tables, or add what's new since the version that's there. */
async function prepare(db) {
  if (await installedVersion(db.query) < VERSION) {
    await db.tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(7201)'); // one instance at a time
      if (await installedVersion(q) >= VERSION) return;
      for (const statement of SCHEMA) await q(statement);
      await q(
        'INSERT INTO onboard_settings (key, value) VALUES (\'schema\', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        [String(VERSION)],
      );
    });
  }
  return db;
}

let current;

export function getDb() {
  if (!current) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new ConfigError('No database. Set DATABASE_URL, or connect Neon in Vercel → Storage.');
    setDb(connect(url));
  }
  return current;
}

export function setDb(db) {
  const ready = prepare(db);
  current = ready;
  // Let the next request retry if the database couldn't be reached.
  ready.catch(() => { if (current === ready) current = undefined; });
  return ready;
}

/** Count a hit in a fixed window. Returns the number of hits so far. */
export async function hit(key, windowSeconds) {
  const db = await getDb();
  const [row] = await db.query(
    `INSERT INTO onboard_rate_limits (key, hits, resets_at)
     VALUES ($1, 1, now() + make_interval(secs => $2::int))
     ON CONFLICT (key) DO UPDATE SET
       hits = CASE WHEN onboard_rate_limits.resets_at <= now() THEN 1 ELSE onboard_rate_limits.hits + 1 END,
       resets_at = CASE WHEN onboard_rate_limits.resets_at <= now() THEN excluded.resets_at ELSE onboard_rate_limits.resets_at END
     RETURNING hits`,
    [key, windowSeconds],
  );
  if (Math.random() < 0.02) await db.query('DELETE FROM onboard_rate_limits WHERE resets_at < now()');
  return row.hits;
}

export async function clearHits(key) {
  await (await getDb()).query('DELETE FROM onboard_rate_limits WHERE key = $1', [key]);
}
