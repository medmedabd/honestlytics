import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { currentHour } from '../utils/date';
import { scanKeys } from '../utils/scan';
import { parseCounterKey, type CounterKey } from './keyParser';

// Moves the counters of finished hours from Redis to Postgres.
export async function drainCounters(redis: Redis, db: Pool): Promise<void> {
  const openHour = currentHour();

  for await (const key of scanKeys(redis, 'hnly:*')) {
    const parsed = parseCounterKey(key);
    if (!parsed || parsed.bucketHour >= openHour) continue;

    // Atomic: an increment arriving now starts a new counter for the next run.
    const value = Number(await redis.getdel(key));
    if (!value) continue;

    try {
      await addToAggregate(db, parsed, value);
    } catch (err) {
      await redis.incrby(key, value); // put it back for the next run
      throw err;
    }
  }
}

async function addToAggregate(db: Pool, key: CounterKey, value: number): Promise<void> {
  if (key.metric === 'event') {
    await db.query(
      `INSERT INTO agg_events_hourly (site_id, event_name, bucket_hour, count)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (site_id, event_name, bucket_hour)
       DO UPDATE SET count = agg_events_hourly.count + EXCLUDED.count`,
      [key.siteId, key.dimension, key.bucketHour, value],
    );
    return;
  }
  const table = key.metric === 'pageviews' ? 'agg_pageviews_hourly' : 'agg_sessions_hourly';
  await db.query(
    `INSERT INTO ${table} (site_id, bucket_hour, count)
     VALUES ($1, $2, $3)
     ON CONFLICT (site_id, bucket_hour)
     DO UPDATE SET count = ${table}.count + EXCLUDED.count`,
    [key.siteId, key.bucketHour, value],
  );
}
