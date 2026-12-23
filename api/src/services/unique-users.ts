import { randomUUID } from 'crypto';
import pool from '../config/postgres';
import redis from '../config/redis';
import type { AnalyticsQuery } from '../middleware/analytics.query';

const DAY_MS = 86_400_000;
const LIVE_DAYS = 3; // the consumer keeps HyperLogLogs in Redis for 72 hours

// Distinct users over the whole range. Adding up the daily counts would count
// someone who came back on seven days seven times, so the daily HyperLogLogs are
// merged instead (about 0.8% standard error).
export async function countUniqueUsers(q: AnalyticsQuery): Promise<number> {
  const { rows } = await pool.query<{ hll_blob: Buffer | null }>(
    `SELECT hll_blob FROM agg_unique_users_daily
     WHERE site_id = $1 AND bucket_date BETWEEN $2::date AND $3::date`,
    [q.site_id, q.from, q.to],
  );
  const blobs = rows.flatMap((r) => (r.hll_blob ? [r.hll_blob] : []));
  // Days aggregated before the HyperLogLogs were stored: count the raw events.
  if (blobs.length < rows.length) return countRawUsers(q);

  try {
    return await mergeCount(q, blobs);
  } catch (err) {
    console.error('Redis unavailable, counting raw events:', (err as Error).message);
    return countRawUsers(q);
  }
}

async function mergeCount(q: AnalyticsQuery, blobs: Buffer[]): Promise<number> {
  const live = Array.from({ length: LIVE_DAYS }, (_, i) => new Date(Date.now() - i * DAY_MS).toISOString().slice(0, 10))
    .filter((day) => day >= q.from && day <= q.to)
    .map((day) => `hnly:${q.site_id}:uu:${day.replace(/-/g, '')}`);
  const id = randomUUID();
  const stored = blobs.map((_, i) => `hnly:tmp:${id}:${i}`);
  if (live.length + stored.length === 0) return 0;

  const multi = redis.multi();
  blobs.forEach((blob, i) => multi.set(stored[i]!, blob, 'EX', 60));
  multi.pfcount(...live, ...stored);
  if (stored.length) multi.del(...stored);
  const results = (await multi.exec()) ?? [];
  const [err, count] = results[blobs.length] ?? [new Error('transaction aborted')];
  if (err) throw err;
  return count as number;
}

async function countRawUsers(q: AnalyticsQuery): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(
    `SELECT COUNT(DISTINCT distinct_id) FROM events
     WHERE site_id = $1 AND client_timestamp >= $2::timestamptz AND client_timestamp < $3::timestamptz + INTERVAL '1 day'`,
    [q.site_id, q.from, q.to],
  );
  return Number(rows[0]!.count);
}
