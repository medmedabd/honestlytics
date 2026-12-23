import { beforeEach, expect, it } from 'vitest';
import { runDrain, runMidnightDrain } from '../../consumer/src/aggregation/drain';
import { withLock } from '../../consumer/src/aggregation/lock';
import { runReconciliation } from '../../consumer/src/aggregation/reconciliation';
import { utcDay } from '../../consumer/src/utils/date';
import { db, redis, resetAll, SITE_ID } from '../helpers';

beforeEach(resetAll);

const uniqueUsers = async () =>
  (await db.query('SELECT approx_count FROM agg_unique_users_daily WHERE bucket_date = $1', [utcDay(1)])).rows[0]?.approx_count;
const seedYesterday = () => redis.pfadd(`hnly:${SITE_ID}:uu:${utcDay(1).replace(/-/g, '')}`, 'a', 'b', 'c');

it('saves daily unique users although the minute job fires at midnight too', async () => {
  await seedYesterday();
  await Promise.all([runDrain(redis, db), runMidnightDrain(redis, db)]);
  expect(await uniqueUsers()).toBe(3);
});

it('reconciliation makes up for a midnight drain that never ran', async () => {
  await seedYesterday();
  await runReconciliation(redis, db);
  expect(await uniqueUsers()).toBe(3);
});

it('a lock is exclusive, and an expired owner cannot release the next one', async () => {
  let innerRan = true;
  await withLock(redis, 'test', 10, async () => {
    innerRan = await withLock(redis, 'test', 10, async () => undefined);
    await redis.set('hnly:lock:test', 'someone-else');
  });
  expect(innerRan).toBe(false);
  expect(await redis.get('hnly:lock:test')).toBe('someone-else');
});
