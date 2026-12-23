import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Honestlytics } from '../../packages/sdk/src';
import type { EventPayload, HonestlyticsConfig } from '../../packages/sdk/src';
import { IncomingEventSchema } from '@honestlytics/shared';

const stored: EventPayload[] = [];
let respond: (batch: EventPayload[]) => number;
const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
  const batch = JSON.parse(init.body) as EventPayload[];
  const status = respond(batch);
  if (status === 0) throw new TypeError('Failed to fetch');
  if (status < 300) stored.push(...batch);
  return { ok: status < 300, status };
});

let client: Honestlytics;
const create = (config: Partial<HonestlyticsConfig> = {}) =>
  (client = new Honestlytics({
    url: 'http://api/',
    write_key: 'key',
    site_id: '09c0fbf1-9b11-4820-9152-95fc9f122c37',
    fetch: fetchMock as unknown as typeof fetch,
    ...config,
  }));
const names = () => stored.map((e) => e.event_name);

beforeEach(() => {
  vi.useFakeTimers();
  stored.length = 0;
  fetchMock.mockClear();
  respond = () => 202;
});
afterEach(async () => {
  respond = () => 202;
  await client.shutdown();
  vi.useRealTimers();
});

it('sends an event the API accepts when only event_name is given', async () => {
  create().track({ event_name: 'signup' });
  await client.flush();
  expect(IncomingEventSchema.safeParse(stored[0]).error).toBeUndefined();
});

it('drops only the event the API rejects and sends the rest', async () => {
  respond = (batch) => (batch.some((e) => e.event_name === 'bad') ? 400 : 202);
  const onFailed = vi.fn();
  create({ onFailed });
  for (const name of ['a', 'b', 'bad', 'c', 'd']) client.track({ event_name: name });
  await client.flush();
  expect(names()).toEqual(['a', 'b', 'c', 'd']);
  expect(client.queueSize).toBe(0);
  expect(onFailed).toHaveBeenCalledTimes(1);
});

it.each([503, 0])('keeps events while the API is unreachable (%i) and delivers them later', async (status) => {
  respond = () => status;
  const onFailed = vi.fn();
  create({ onFailed, retry: 3 }).track({ event_name: 'kept' });
  const flushed = client.flush(); // must not reject
  await vi.advanceTimersByTimeAsync(3_100);
  await flushed;
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(onFailed).toHaveBeenCalledTimes(1);
  expect(client.queueSize).toBe(1);

  respond = () => 202;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(names()).toEqual(['kept']);
});

it('keeps one session until 30 minutes without activity', async () => {
  create();
  client.track({ event_name: 'a' });
  await vi.advanceTimersByTimeAsync(29 * 60_000);
  client.track({ event_name: 'b' });
  await vi.advanceTimersByTimeAsync(31 * 60_000);
  client.track({ event_name: 'c' });
  await client.flush();
  const [a, b, c] = stored.map((e) => e.session_id);
  expect(b).toBe(a);
  expect(c).not.toBe(a);
});

it('drops the oldest events when the queue is full', async () => {
  create({ maxQueueSize: 2, maxBatchSize: 100 });
  for (const name of ['a', 'b', 'c']) client.track({ event_name: name });
  await client.flush();
  expect(names()).toEqual(['b', 'c']);
});
