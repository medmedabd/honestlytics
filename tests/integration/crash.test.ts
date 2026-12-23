import type { ChildProcess } from 'child_process';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { countEvents, db, enqueue, makeEvent, redis, resetAll, SITE_ID, startProcess, stopProcess, waitFor } from '../helpers';

let consumer: ChildProcess;
const start = () => (consumer = startProcess('consumer/dist/index.js'));

beforeEach(resetAll);
afterEach(() => stopProcess(consumer));

it('loses nothing when the consumer is killed mid-load', async () => {
  const total = 10_000;
  await enqueue(Array.from({ length: total }, () => makeEvent()));

  for (let kill = 1; kill <= 4; kill++) {
    const before = await countEvents();
    start();
    await waitFor(async () => (await countEvents()) > before + 200, 'consumer making progress');
    await stopProcess(consumer, 'SIGKILL');
  }
  expect(await countEvents()).toBeLessThan(total); // the kills really were mid-load

  start();
  await waitFor(async () => (await countEvents()) === total, `all ${total} events stored`);
});

it('does not count an event again when it is redelivered without its Redis key', async () => {
  const event = makeEvent({ event_name: 'redelivered' });
  const pending = async () => {
    const keys = await redis.keys(`hnly:${SITE_ID}:event:redelivered:*`);
    return keys.length ? Number(await redis.get(keys[0]!)) : 0;
  };
  start();
  await enqueue([event]);
  await waitFor(async () => (await pending()) === 1, 'first delivery counted');
  await redis.del(`hnly:dedup:${event.event_id}`);
  await enqueue([event, makeEvent({ event_name: 'marker' })]);
  await waitFor(async () => (await countEvents('marker')) === 1, 'second delivery processed');
  expect(await pending()).toBe(1);
  expect((await db.query('SELECT 1 FROM events WHERE event_id = $1', [event.event_id])).rowCount).toBe(1);
});
