import type { ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  API_URL, countEvents, db, deadCount, enqueue, makeEvent, postBatch, resetAll, SITE_ID, startApi, startProcess, stopProcess, waitFor, WRITE_KEY,
} from '../helpers';

let api: ChildProcess;
let consumer: ChildProcess;

beforeAll(async () => {
  await resetAll();
  api = startApi();
  consumer = startProcess('consumer/dist/index.js');
  await waitFor(async () => (await fetch(`${API_URL}/health`)).ok, 'api healthy');
});
afterAll(() => Promise.all([stopProcess(api), stopProcess(consumer)]));
beforeEach(resetAll);

it.each([
  ['null distinct_id', { distinct_id: null }],
  ['session_id that is not a UUID', { session_id: 'abc' }],
  ['event_name over 128 characters', { event_name: 'x'.repeat(129) }],
  ['NUL character in properties', { properties: { a: '\u0000' } }],
])('rejects an event the consumer could not store: %s', async (_name, bad) => {
  const res = await postBatch([makeEvent(), makeEvent(bad)]);
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: 'invalid event', index: 1 });
});

it('stores everything it accepts, including optional fields left out', async () => {
  const minimal = { event_id: randomUUID(), site_id: SITE_ID, event_name: 'minimal', distinct_id: 'd1' };
  expect((await postBatch([minimal, makeEvent({ event_name: 'full', user_id: 'user-42' })])).status).toBe(202);
  await waitFor(async () => (await countEvents()) === 2, 'both stored');
  const { rows } = await db.query(`SELECT user_id, server_timestamp IS NOT NULL AS stamped FROM events ORDER BY event_name`);
  expect(rows).toEqual([{ user_id: 'user-42', stamped: true }, { user_id: null, stamped: true }]);
});

it('dead-letters what can never be stored, at once and without blocking the rest', async () => {
  await enqueue([{ nonsense: true }, makeEvent({ site_id: randomUUID() }), makeEvent({ event_name: 'good' })]);
  await waitFor(async () => (await countEvents('good')) === 1, 'good event stored', 5_000);
  await waitFor(async () => (await deadCount()) === 2, 'two dead letters', 5_000);
});

it.each([
  ['batch that is not an array', '/event/batch', '{"a":1}', 400],
  ['malformed JSON', '/event', '{bad', 400],
  ['oversized body', '/event', JSON.stringify({ a: 'x'.repeat(1_100_000) }), 413],
])('answers bad input with JSON and no stack trace: %s', async (_name, path, body, status) => {
  const res = await fetch(API_URL + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-write-key': WRITE_KEY }, body });
  expect(res.status).toBe(status);
  expect(await res.json()).toHaveProperty('error');
});

it.each(['site_id=abc', `site_id=${SITE_ID}&from=yesterday`, `site_id=${SITE_ID}&from=2026-02-01&to=2026-01-01`])(
  'answers a bad analytics query with 400: %s',
  async (query) => {
    expect((await fetch(`${API_URL}/analytics/summary?${query}`)).status).toBe(400);
  },
);

it('accepts a page-close beacon, which arrives as text/plain', async () => {
  const beacon = (body: string) =>
    fetch(`${API_URL}/event/batch?write_key=${WRITE_KEY}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body });
  expect((await beacon(JSON.stringify([makeEvent({ event_name: 'beacon' })]))).status).toBe(202);
  expect((await beacon('nope')).status).toBe(400);
  await waitFor(async () => (await countEvents('beacon')) === 1, 'beacon stored');
});
