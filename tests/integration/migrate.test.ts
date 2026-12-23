import { expect, it } from 'vitest';
import { migrate } from '../../consumer/src/migrate';
import { testEnv } from '../env';

it('is idempotent', async () => {
  expect(await migrate(testEnv.POSTGRES_URL, { seed: true })).toEqual([]);
});
