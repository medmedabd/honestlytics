// Recomputes aggregates from the raw events.
//   npm run reconcile -- --metric=all --from=2026-05-01 --to=2026-05-07
import 'dotenv/config';
import { parseArgs } from 'util';
import { reconcileCounters } from '../aggregation/reconciliation';
import { computeSessionDuration } from '../aggregation/sessionDuration';
import { reconcileUniqueUsers } from '../aggregation/uniqueUsers';
import pool from '../config/postgres';
import redis, { waitForRedis } from '../config/redis';
import { daysBetween, utcDay } from '../utils/date';

const jobs: Record<string, (day: string) => Promise<void>> = {
  counters: (day) => reconcileCounters(redis, pool, day), // pageviews, events, sessions
  'unique-users': (day) => reconcileUniqueUsers(redis, pool, day),
  'session-duration': (day) => computeSessionDuration(pool, day),
};

function readArgs(): { metrics: string[]; days: string[] } {
  const { values } = parseArgs({
    options: {
      metric: { type: 'string', default: 'all' },
      date: { type: 'string', default: utcDay(1) },
      from: { type: 'string' },
      to: { type: 'string' },
    },
  });
  const from = values.from ?? values.date;
  const to = values.to ?? values.from ?? values.date;
  for (const day of [from, to]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new Error(`invalid date: ${day}`);
  }
  if (values.metric !== 'all' && !jobs[values.metric]) {
    throw new Error(`unknown metric: ${values.metric} (use all, ${Object.keys(jobs).join(', ')})`);
  }
  return { metrics: values.metric === 'all' ? Object.keys(jobs) : [values.metric], days: daysBetween(from, to) };
}

async function main(): Promise<void> {
  const { metrics, days } = readArgs();
  await waitForRedis();
  for (const day of days) {
    for (const metric of metrics) {
      await jobs[metric]!(day);
      console.log(`[reconcile] ${day} ${metric} done`);
    }
  }
}

main()
  .catch((err: Error) => {
    console.error(`[reconcile] failed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
    redis.disconnect();
  });
