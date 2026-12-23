import type { ChildProcess } from 'child_process';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  API_URL, countEvents, dropBrokerConnections, enqueue, makeEvent, postBatch, resetAll, startApi, startProcess, stopProcess, waitFor,
} from '../helpers';

let api: ChildProcess;
let consumer: ChildProcess;
const healthy = async () => (await fetch(`${API_URL}/health`)).status === 200;

beforeEach(async () => {
  await resetAll();
  api = startApi();
  consumer = startProcess('consumer/dist/index.js');
  await waitFor(healthy, 'api healthy');
});
afterEach(() => Promise.all([stopProcess(api), stopProcess(consumer)]));

it('api and consumer recover on their own when the broker drops them', async () => {
  expect((await postBatch([makeEvent({ event_name: 'before' })])).status).toBe(202);
  await waitFor(async () => (await countEvents('before')) === 1, 'event before the outage');

  await dropBrokerConnections(['honestlytics-api', 'honestlytics-consumer']);

  await waitFor(async () => (await postBatch([makeEvent({ event_name: 'after' })])).status === 202, 'api accepts again');
  await waitFor(async () => (await countEvents('after')) === 1, 'consumer stores again');
});

// Windows has no SIGTERM: child.kill() always terminates there.
it.skipIf(process.platform === 'win32')('finishes its work and exits cleanly on SIGTERM', async () => {
  await enqueue(Array.from({ length: 2_000 }, () => makeEvent()));
  await waitFor(async () => (await countEvents()) > 100, 'consumer working');
  expect(await stopProcess(consumer, 'SIGTERM')).toBe(0);
  expect(await stopProcess(api, 'SIGTERM')).toBe(0);
  consumer = startProcess('consumer/dist/index.js');
  await waitFor(async () => (await countEvents()) === 2_000, 'the rest is picked up after a restart');
});
