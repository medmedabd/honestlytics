import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { utcDay } from '../utils/date';
import { withLock } from './lock';
import { drainCounters } from './drainCounters';
import { computeSessionDuration } from './sessionDuration';
import { drainUniqueUsers } from './uniqueUsers';

export async function runDrain(redis: Redis, db: Pool): Promise<void> {
  const ran = await withLock(redis, 'counters', 55, () => drainCounters(redis, db));
  console.log(ran ? '[drain] counters done' : '[drain] skipped, another instance is running');
}

export async function runMidnightDrain(redis: Redis, db: Pool): Promise<void> {
  const ran = await withLock(redis, 'daily', 600, async () => {
    await drainUniqueUsers(redis, db, utcDay(1));
    await computeSessionDuration(db, utcDay(1));
  });
  console.log(ran ? '[midnight-drain] done' : '[midnight-drain] skipped, another instance is running');
}
