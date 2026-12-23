import type { QueuedEvent } from '@honestlytics/shared';
import type { ChainableCommander } from 'ioredis';
import redis from '../config/redis';
import { UNIQUE_USERS_TTL_SECONDS, uniqueUsersKey } from './uniqueUsers';

const SEEN_TTL_SECONDS = 48 * 60 * 60;

// Adds a batch of newly stored events to the live counters in two round trips.
export async function incrementCounters(events: QueuedEvent[]): Promise<void> {
  const counters = new Map<string, number>();
  const users = new Map<string, Set<string>>();
  const sessions = new Map<string, { seenKey: string; sessionId: string; counter: string }>();
  const bump = (key: string) => counters.set(key, (counters.get(key) ?? 0) + 1);

  for (const event of events) {
    const utc = new Date(event.client_timestamp).toISOString(); // 2026-05-06T14:...
    const day = utc.slice(0, 10);
    const hour = utc.slice(0, 13).replace(/\D/g, '');
    const prefix = `hnly:${event.site_id}`;

    if (event.event_name === 'page_view') bump(`${prefix}:pageviews:_:${hour}`);
    bump(`${prefix}:event:${event.event_name}:${hour}`);

    const usersKey = uniqueUsersKey(event.site_id, day);
    if (!users.has(usersKey)) users.set(usersKey, new Set());
    users.get(usersKey)!.add(event.distinct_id);

    if (event.session_id) {
      const seenKey = `${prefix}:seen_sessions:${day}`;
      const id = `${seenKey}:${event.session_id}`;
      if (!sessions.has(id)) {
        sessions.set(id, { seenKey, sessionId: event.session_id, counter: `${prefix}:sessions:_:${hour}` });
      }
    }
  }

  const first = redis.pipeline();
  // A session counts once per site and day: SADD tells which ones are new.
  const newSessions = [...sessions.values()];
  for (const s of newSessions) first.sadd(s.seenKey, s.sessionId);
  for (const seenKey of new Set(newSessions.map((s) => s.seenKey))) first.expire(seenKey, SEEN_TTL_SECONDS);
  for (const [key, ids] of users) {
    first.pfadd(key, ...ids);
    first.expire(key, UNIQUE_USERS_TTL_SECONDS);
  }
  for (const [key, count] of counters) first.incrby(key, count);
  const results = await run(first);

  const sessionCounters = new Map<string, number>();
  newSessions.forEach((s, i) => {
    if (results[i] === 1) sessionCounters.set(s.counter, (sessionCounters.get(s.counter) ?? 0) + 1);
  });
  if (sessionCounters.size === 0) return;
  const second = redis.pipeline();
  for (const [key, count] of sessionCounters) second.incrby(key, count);
  await run(second);
}

// exec() reports command errors in its result instead of throwing.
async function run(pipeline: ChainableCommander): Promise<unknown[]> {
  return ((await pipeline.exec()) ?? []).map(([err, value]) => {
    if (err) throw err;
    return value;
  });
}
