import { readdir, readFile } from 'fs/promises';
import path from 'path';
import { Client } from 'pg';

const DB_DIR = path.resolve(__dirname, '../../db');
const LOCK_ID = 727274;

// Applies db/migrations/*.sql in name order, once each. Safe to run on every
// start and from several containers at once (advisory lock).
export async function migrate(connectionString: string, opts: { seed: boolean }): Promise<string[]> {
  const db = new Client({ connectionString });
  await db.connect();
  const applied: string[] = [];

  try {
    await db.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await db.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // Databases created before migrations existed already have the 001 schema.
    await db.query(`
      INSERT INTO schema_migrations (name)
      SELECT '001_init.sql' WHERE to_regclass('public.events') IS NOT NULL
      ON CONFLICT DO NOTHING
    `);

    const { rows } = await db.query<{ name: string }>('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    const files = (await readdir(path.join(DB_DIR, 'migrations'))).filter((f) => f.endsWith('.sql')).sort();

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(DB_DIR, 'migrations', file), 'utf8');
      try {
        await db.query('BEGIN');
        await db.query(sql);
        await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await db.query('COMMIT');
      } catch (err) {
        await db.query('ROLLBACK');
        throw new Error(`migration ${file} failed`, { cause: err });
      }
      applied.push(file);
    }

    if (opts.seed) await db.query(await readFile(path.join(DB_DIR, 'seed.sql'), 'utf8'));
  } finally {
    await db.end(); // also releases the advisory lock
  }
  return applied;
}
