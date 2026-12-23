import type { ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { API_URL, makeEvent, postBatch, READ_KEY, SITE_ID, startApi, stopProcess, waitFor, WRITE_KEY } from '../helpers';

let api: ChildProcess;
beforeAll(async () => {
  api = startApi();
  await waitFor(async () => (await fetch(`${API_URL}/health`)).ok, 'api healthy');
});
afterAll(() => stopProcess(api));

const summary = (siteId: string, headers: Record<string, string>) =>
  fetch(`${API_URL}/analytics/summary?site_id=${siteId}`, { headers });

it('accepts events only with a valid write key, for its own site', async () => {
  expect((await postBatch([makeEvent()])).status).toBe(202);
  expect((await postBatch([makeEvent()], { 'x-write-key': 'nope' })).status).toBe(401);
  expect((await postBatch([makeEvent({ site_id: randomUUID() })])).status).toBe(403);
});

it('shows analytics only with the read key of that site', async () => {
  expect((await summary(SITE_ID, { 'x-read-key': READ_KEY })).status).toBe(200);
  expect((await summary(SITE_ID, {})).status).toBe(401);
  expect((await summary(SITE_ID, { 'x-read-key': WRITE_KEY })).status).toBe(401);
  expect((await summary(randomUUID(), { 'x-read-key': READ_KEY })).status).toBe(403);
});

it('takes events from any origin, but lets only allowed origins read analytics', async () => {
  const allowed = async (path: string) =>
    (await fetch(API_URL + path, { method: 'OPTIONS', headers: { Origin: 'https://shop.example', 'Access-Control-Request-Method': 'POST' } }))
      .headers.get('access-control-allow-origin');
  expect(await allowed('/event/batch')).toBe('*');
  expect(await allowed('/analytics/summary')).toBeNull();
});
