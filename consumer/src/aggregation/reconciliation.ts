import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { currentHour, utcDay } from '../utils/date';
import { scanKeys } from '../utils/scan';
import { parseCounterKey } from './keyParser';
import { withLock } from './lock';
import { computeSessionDuration } from './sessionDuration';
import { reconcileUniqueUsers } from './uniqueUsers';

const LOCK_TTL_SECONDS = 600;
const LOCK_WAIT_MS = 60_000;

// Recounts the hourly aggregates of one day from the events table, which is the
// source of truth.
//
// Counts still waiting in Redis for those hours are discarded first: the recount
// includes them, and draining them later would count them twice. The current hour
// is left alone, it is still being counted. It holds the drain's lock, so no
// drain can run in between.
export async function reconcileCounters(redis: Redis, db: Pool, day: string): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_MS;
  while (!(await withLock(redis, 'counters', LOCK_TTL_SECONDS, () => recount(redis, db, day)))) {
    if (Date.now() > deadline) throw new Error('could not get the counters lock');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function recount(redis: Redis, db: Pool, day: string): Promise<void> {
  const start = new Date(day);
  const end = new Date(Math.min(start.getTime() + 86_400_000, currentHour().getTime()));
  if (end <= start) return;

  for await (const key of scanKeys(redis, `hnly:*:${day.replace(/-/g, '')}??`)) {
    const parsed = parseCounterKey(key);
    if (parsed && parsed.bucketHour >= start && parsed.bucketHour < end) await redis.del(key);
  }

  const range = [start, end];
  await db.query(
    `INSERT INTO agg_pageviews_hourly (site_id, bucket_hour, count)
     SELECT site_id, DATE_TRUNC('hour', client_timestamp), COUNT(*)
     FROM events
     WHERE client_timestamp >= $1 AND client_timestamp < $2 AND event_name = 'page_view'
     GROUP BY 1, 2
     ON CONFLICT (site_id, bucket_hour) DO UPDATE SET count = EXCLUDED.count`,
    range,
  );
  await db.query(
    `INSERT INTO agg_events_hourly (site_id, event_name, bucket_hour, count)
     SELECT site_id, event_name, DATE_TRUNC('hour', client_timestamp), COUNT(*)
     FROM events
     WHERE client_timestamp >= $1 AND client_timestamp < $2
     GROUP BY 1, 2, 3
     ON CONFLICT (site_id, event_name, bucket_hour) DO UPDATE SET count = EXCLUDED.count`,
    range,
  );
  // A session counts once a day, in the hour of its first event.
  await db.query(
    `INSERT INTO agg_sessions_hourly (site_id, bucket_hour, count)
     SELECT site_id, DATE_TRUNC('hour', first_seen), COUNT(*)
     FROM (
       SELECT site_id, MIN(client_timestamp) AS first_seen
       FROM events
       WHERE client_timestamp >= $1 AND client_timestamp < $2 AND session_id IS NOT NULL
       GROUP BY site_id, session_id
     ) s
     GROUP BY 1, 2
     ON CONFLICT (site_id, bucket_hour) DO UPDATE SET count = EXCLUDED.count`,
    range,
  );
}

// Nightly. Two days, so late events and a missed night are corrected as well.
export async function runReconciliation(redis: Redis, db: Pool): Promise<void> {
  const ran = await withLock(redis, 'reconciliation', LOCK_TTL_SECONDS, async () => {
    for (const day of [utcDay(2), utcDay(1)]) {
      await reconcileCounters(redis, db, day);
      await reconcileUniqueUsers(redis, db, day);
      await computeSessionDuration(db, day);
      console.log(`[reconciliation] ${day} done`);
    }
  });
  if (!ran) console.log('[reconciliation] skipped, another instance is running');
}
