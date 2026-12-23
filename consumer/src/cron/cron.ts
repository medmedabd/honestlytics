import cron from 'node-cron';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { runDrain, runMidnightDrain } from '../aggregation/drain';
import { runReconciliation } from '../aggregation/reconciliation';

const schedule = (name: string, expression: string, job: () => Promise<void>) =>
  cron.schedule(
    expression,
    () => job().catch((err) => console.error(`[cron] ${name} failed:`, err)),
    { timezone: 'UTC' },
  );

export function startCronJobs(redis: Redis, db: Pool): void {
  schedule('drain', '* * * * *', () => runDrain(redis, db));
  schedule('midnight-drain', '0 0 * * *', () => runMidnightDrain(redis, db));
  schedule('reconciliation', '5 0 * * *', () => runReconciliation(redis, db));
  console.log('[cron] jobs registered');
}
