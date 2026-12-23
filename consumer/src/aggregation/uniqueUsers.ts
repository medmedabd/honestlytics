import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { scanKeys } from '../utils/scan';

const FETCH_SIZE = 5_000;
export const UNIQUE_USERS_TTL_SECONDS = 72 * 60 * 60; // long enough for two nightly runs
export const uniqueUsersKey = (siteId: string, day: string) => `hnly:${siteId}:uu:${day.replace(/-/g, '')}`;

// Writes one day of unique users: the count, and the HyperLogLog itself so that
// several days can be merged into one count without counting anyone twice. The
// Redis key stays until it expires, so running this again picks up late events.
export async function drainUniqueUsers(redis: Redis, db: Pool, day: string): Promise<void> {
  for await (const key of scanKeys(redis, uniqueUsersKey('*', day))) {
    const siteId = key.split(':')[1]!;
    const [count, hll] = await Promise.all([redis.pfcount(key), redis.getBuffer(key)]);
    if (!hll) continue;
    await db.query(
      `INSERT INTO agg_unique_users_daily (site_id, bucket_date, approx_count, hll_blob)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (site_id, bucket_date)
       DO UPDATE SET approx_count = EXCLUDED.approx_count, hll_blob = EXCLUDED.hll_blob`,
      [siteId, day, count, hll],
    );
  }
}

// Adds every user found in the raw events, then drains. Adding someone twice to a
// HyperLogLog changes nothing, so this only fills gaps.
export async function reconcileUniqueUsers(redis: Redis, db: Pool, day: string): Promise<void> {
  const client = await db.connect();
  // Without a listener, losing the connection here would crash the process. The
  // query in progress rejects, which is enough.
  const ignore = () => undefined;
  client.on('error', ignore);
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`
      DECLARE day_users NO SCROLL CURSOR FOR
      SELECT DISTINCT site_id, distinct_id FROM events
      WHERE client_timestamp >= '${new Date(day).toISOString()}'::timestamptz
        AND client_timestamp < '${new Date(day).toISOString()}'::timestamptz + INTERVAL '1 day'
    `);
    for (;;) {
      const { rows } = await client.query<{ site_id: string; distinct_id: string }>(`FETCH ${FETCH_SIZE} FROM day_users`);
      if (rows.length === 0) break;
      const pipeline = redis.pipeline();
      for (const row of rows) pipeline.pfadd(uniqueUsersKey(row.site_id, day), row.distinct_id);
      for (const siteId of new Set(rows.map((r) => r.site_id))) {
        pipeline.expire(uniqueUsersKey(siteId, day), UNIQUE_USERS_TTL_SECONDS);
      }
      await pipeline.exec();
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.off('error', ignore);
    client.release();
  }
  await drainUniqueUsers(redis, db, day);
}
