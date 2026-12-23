import type { ChildProcess } from 'child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { countEvents, enqueue, makeEvent, resetAll, startProcess, stopProcess, waitFor } from '../helpers';

let consumer: ChildProcess;

beforeAll(async () => {
  await resetAll();
  consumer = startProcess('consumer/dist/index.js');
});
afterAll(() => stopProcess(consumer));

it('stores queued events once, even when they are delivered twice', async () => {
  const events = Array.from({ length: 50 }, () => makeEvent());
  await enqueue([...events, ...events]);
  await enqueue([makeEvent({ event_name: 'last' })]);
  await waitFor(async () => (await countEvents('last')) === 1, 'queue drained');
  expect(await countEvents('page_view')).toBe(50);
});
