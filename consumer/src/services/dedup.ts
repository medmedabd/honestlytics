import redis from '../config/redis';

// Remembers stored event_ids for a day, to skip repeats before they reach
// Postgres. Only a fast path: ids are added after the insert, and any Redis
// problem just means Postgres does the check.
const TTL_SECONDS = 86_400;
const key = (eventId: string) => `hnly:dedup:${eventId}`;

export async function findStored(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  try {
    const values = await redis.mget(ids.map(key));
    return new Set(ids.filter((_, i) => values[i] !== null));
  } catch {
    return new Set();
  }
}

export async function markStored(ids: string[]): Promise<void> {
  const pipeline = redis.pipeline();
  for (const id of ids) pipeline.set(key(id), '1', 'EX', TTL_SECONDS);
  await pipeline.exec().catch(() => undefined);
}
