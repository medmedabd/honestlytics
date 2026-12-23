import type { ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { countEvents, db, deadCount, enqueue, makeEvent, resetAll, startProcess, stopProcess, waitFor } from '../helpers';

let consumer: ChildProcess;
beforeEach(async () => {
  await resetAll();
  consumer = startProcess('consumer/dist/index.js');
});
afterEach(() => stopProcess(consumer));

it('holds events through a Postgres failure instead of dead-lettering them', async () => {
  await db.query('ALTER TABLE events RENAME TO events_gone');
  try {
    await enqueue(Array.from({ length: 1_500 }, () => makeEvent()));
    await new Promise((resolve) => setTimeout(resolve, 5_000)); // several failed attempts
  } finally {
    await db.query('ALTER TABLE events_gone RENAME TO events');
  }
  await waitFor(async () => (await countEvents()) === 1_500, 'all events stored');
  expect(await deadCount()).toBe(0);
});

it('takes only the bad events out of a batch', async () => {
  const events = Array.from({ length: 1_000 }, (_, i) =>
    i % 250 === 7 ? makeEvent({ site_id: randomUUID() }) : makeEvent(),
  );
  await enqueue(events);
  await waitFor(async () => (await countEvents()) === 996, 'good events stored');
  await waitFor(async () => (await deadCount()) === 4, 'bad events dead-lettered');
});

it('keeps storing at speed while Redis is down', async () => {
  await stopProcess(consumer);
  consumer = startProcess('consumer/dist/index.js', { REDIS_URL: 'redis://localhost:1' });
  await enqueue(Array.from({ length: 5_000 }, () => makeEvent()));
  await waitFor(async () => (await countEvents()) === 5_000, 'all events stored', 15_000);
});
