import type { QueuedEvent } from '@honestlytics/shared';
import redis from '../config/redis';
import { UNIQUE_USERS_TTL_SECONDS, uniqueUsersKey } from './uniqueUsers';

const SEEN_TTL_SECONDS = 48 * 60 * 60;

export async function incrementAggregationCounters(event: QueuedEvent): Promise<void> {
  const utc = new Date(event.client_timestamp).toISOString(); // 2026-05-06T14:...
  const day = utc.slice(0, 10);
  const hour = utc.slice(0, 13).replace(/\D/g, '');
  const prefix = `hnly:${event.site_id}`;

  const pipeline = redis.pipeline();
  if (event.event_name === 'page_view') pipeline.incr(`${prefix}:pageviews:_:${hour}`);
  pipeline.incr(`${prefix}:event:${event.event_name}:${hour}`);
  pipeline.pfadd(uniqueUsersKey(event.site_id, day), event.distinct_id);
  pipeline.expire(uniqueUsersKey(event.site_id, day), UNIQUE_USERS_TTL_SECONDS);
  await run(pipeline);

  // A session counts once per site and day.
  if (event.session_id) {
    const seenKey = `${prefix}:seen_sessions:${day}`;
    const isNew = await redis.sadd(seenKey, event.session_id);
    if (isNew) {
      await redis.expire(seenKey, SEEN_TTL_SECONDS);
      await redis.incr(`${prefix}:sessions:_:${hour}`);
    }
  }
}

// exec() reports command errors in its result instead of throwing.
async function run(pipeline: ReturnType<typeof redis.pipeline>): Promise<void> {
  const failed = (await pipeline.exec())?.find(([err]) => err);
  if (failed?.[0]) throw failed[0];
}
