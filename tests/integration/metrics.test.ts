import type { ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { incrementCounters } from '../../consumer/src/aggregation/increment';
import { drainCounters } from '../../consumer/src/aggregation/drainCounters';
import { reconcileCounters } from '../../consumer/src/aggregation/reconciliation';
import { drainUniqueUsers, reconcileUniqueUsers, uniqueUsersKey } from '../../consumer/src/aggregation/uniqueUsers';
import { waitForRedis } from '../../consumer/src/config/redis';
import { insertEvents } from '../../consumer/src/repositories/event.repository';
import { currentHour, utcDay } from '../../consumer/src/utils/date';
import { API_URL, db, makeEvent, READ_KEY, redis, resetAll, SITE_ID, startApi, stopProcess, waitFor } from '../helpers';

let api: ChildProcess;
beforeAll(async () => {
  await waitForRedis();
  api = startApi();
  await waitFor(async () => (await fetch(`${API_URL}/health`)).ok, 'api healthy');
});
afterAll(() => stopProcess(api));
beforeEach(resetAll);

type TestEvent = Parameters<typeof insertEvents>[0][number];
const store = async (overrides: Record<string, unknown>) => {
  const event = makeEvent(overrides) as TestEvent;
  await insertEvents([event]);
  await incrementCounters([event]);
};
const lastHour = () => new Date(currentHour().getTime() - 1000).toISOString();
const dayOf = (iso: string) => iso.slice(0, 10);
const eventCount = async (name: string) =>
  Number((await db.query('SELECT SUM(count) AS n FROM agg_events_hourly WHERE event_name = $1', [name])).rows[0].n);
const summary = async (from: string, to: string) => {
  const res = await fetch(`${API_URL}/analytics/summary?site_id=${SITE_ID}&from=${from}&to=${to}`, {
    headers: { 'x-read-key': READ_KEY },
  });
  return ((await res.json()) as { data: Record<string, number> }).data;
};

it.each(['signup', 'cart:add'])('drains the counter of %s once its hour is over', async (event_name) => {
  await store({ event_name, client_timestamp: lastHour() });
  await drainCounters(redis, db);
  await drainCounters(redis, db);
  expect(await eventCount(event_name)).toBe(1);
  expect(await redis.keys(`*${event_name}*`)).toEqual([]);
});

it('does not count twice when a day is reconciled before its counters are drained', async () => {
  const client_timestamp = lastHour();
  for (let i = 0; i < 5; i++) await store({ event_name: 'signup', client_timestamp });
  await reconcileCounters(redis, db, dayOf(client_timestamp));
  expect(await eventCount('signup')).toBe(5);
  await drainCounters(redis, db);
  await reconcileCounters(redis, db, dayOf(client_timestamp));
  expect(await eventCount('signup')).toBe(5);
});

it('leaves the hour in progress to the live counters', async () => {
  await store({ event_name: 'now', client_timestamp: new Date().toISOString() });
  await reconcileCounters(redis, db, utcDay(0));
  expect(await eventCount('now')).toBe(0);
  expect(await redis.keys(`*:event:now:*`)).toHaveLength(1);
});

it('keeps the counter when Postgres fails', async () => {
  await store({ event_name: 'signup', client_timestamp: lastHour() });
  await db.query('ALTER TABLE agg_events_hourly RENAME TO agg_events_hourly_gone');
  try {
    // Key order is random, so another metric may be drained first.
    await expect(drainCounters(redis, db)).rejects.toThrow('agg_events_hourly');
  } finally {
    await db.query('ALTER TABLE agg_events_hourly_gone RENAME TO agg_events_hourly');
  }
  await drainCounters(redis, db);
  expect(await eventCount('signup')).toBe(1);
});

it('counts a returning user once over a range', async () => {
  for (const daysAgo of [3, 2, 1, 0]) {
    const client_timestamp = `${utcDay(daysAgo)}T00:00:01Z`;
    await store({ distinct_id: 'returning', client_timestamp });
    await store({ distinct_id: `only-${daysAgo}`, client_timestamp });
    if (daysAgo > 0) await drainUniqueUsers(redis, db, utcDay(daysAgo));
  }
  expect((await summary(utcDay(3), utcDay(0))).unique_users).toBe(5);
  await redis.flushdb(); // only the stored HyperLogLogs are left
  expect((await summary(utcDay(3), utcDay(1))).unique_users).toBe(4);
});

it('rebuilds unique users from raw events, and counts them directly without a HyperLogLog', async () => {
  const day = utcDay(5);
  for (const distinct_id of ['a', 'a', 'b']) {
    await insertEvents([makeEvent({ distinct_id, client_timestamp: `${day}T10:00:00Z` }) as TestEvent]);
  }
  await db.query('INSERT INTO agg_unique_users_daily (site_id, bucket_date, approx_count) VALUES ($1, $2, 99)', [SITE_ID, day]);
  expect((await summary(day, day)).unique_users).toBe(2);
  await reconcileUniqueUsers(redis, db, day);
  const { rows } = await db.query('SELECT approx_count, hll_blob IS NOT NULL AS stored FROM agg_unique_users_daily');
  expect(rows).toEqual([{ approx_count: 2, stored: true }]);
});

it('counts a batch exactly: events, pageviews, sessions and users', async () => {
  const session_id = randomUUID();
  const client_timestamp = lastHour();
  const events = [
    makeEvent({ session_id, distinct_id: 'u1', client_timestamp }),
    makeEvent({ session_id, distinct_id: 'u1', client_timestamp, event_name: 'click' }),
    makeEvent({ distinct_id: 'u2', client_timestamp }),
  ] as TestEvent[];
  await insertEvents(events);
  await incrementCounters(events);
  await drainCounters(redis, db);
  const total = async (table: string) => Number((await db.query(`SELECT SUM(count) AS n FROM ${table}`)).rows[0].n);
  expect(await total('agg_events_hourly')).toBe(3);
  expect(await total('agg_pageviews_hourly')).toBe(2);
  expect(await total('agg_sessions_hourly')).toBe(2);
  expect(await redis.pfcount(uniqueUsersKey(SITE_ID, dayOf(client_timestamp)))).toBe(2);
});
