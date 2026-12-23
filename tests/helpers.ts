import { spawn, type ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import amqp from 'amqplib';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { rabbitManagement, testEnv } from './env';

export const WRITE_KEY = 'wk_demo';
export const READ_KEY = 'rk_demo';
export const SITE_ID = '09c0fbf1-9b11-4820-9152-95fc9f122c37';
export const db = new Pool({ connectionString: testEnv.POSTGRES_URL, options: '-c timezone=UTC' });
export const redis = new Redis(testEnv.REDIS_URL);

export const makeEvent = (overrides: Record<string, unknown> = {}) => ({
  event_id: randomUUID(),
  site_id: SITE_ID,
  event_name: 'page_view',
  distinct_id: randomUUID(),
  session_id: randomUUID(),
  client_timestamp: new Date().toISOString(),
  server_timestamp: new Date().toISOString(),
  page: '/',
  html_element: null,
  sdk_version: 'test',
  ...overrides,
});

export async function withChannel<T>(fn: (ch: amqp.ConfirmChannel) => Promise<T>): Promise<T> {
  const conn = await amqp.connect(testEnv.RABBITMQ_URL);
  try {
    const ch = await conn.createConfirmChannel();
    await ch.assertQueue(testEnv.RABBITMQ_QUEUE, { durable: true });
    await ch.assertQueue(testEnv.RABBITMQ_DEAD_QUEUE, { durable: true });
    return await fn(ch);
  } finally {
    await conn.close();
  }
}

export const enqueue = (events: unknown[]) =>
  withChannel(async (ch) => {
    for (const e of events) ch.sendToQueue(testEnv.RABBITMQ_QUEUE, Buffer.from(JSON.stringify(e)), { persistent: true });
    await ch.waitForConfirms();
  });

export const deadCount = () =>
  withChannel(async (ch) => (await ch.checkQueue(testEnv.RABBITMQ_DEAD_QUEUE)).messageCount);

export async function resetAll(): Promise<void> {
  await db.query(
    'TRUNCATE events, agg_pageviews_hourly, agg_events_hourly, agg_sessions_hourly, agg_unique_users_daily, agg_session_duration_daily',
  );
  await redis.flushdb();
  await withChannel(async (ch) => {
    await ch.purgeQueue(testEnv.RABBITMQ_QUEUE);
    await ch.purgeQueue(testEnv.RABBITMQ_DEAD_QUEUE);
  });
}

export const countEvents = async (name?: string) =>
  Number((await db.query('SELECT COUNT(*) FROM events WHERE $1::text IS NULL OR event_name = $1', [name ?? null])).rows[0].count);

// Runs a built service as a real process, so tests can kill it.
export function startProcess(entry: string, env: Record<string, string> = {}): ChildProcess {
  return spawn(process.execPath, [entry], {
    env: { ...process.env, ...testEnv, ...env },
    stdio: process.env.DEBUG_SERVICES ? 'inherit' : 'ignore',
  });
}

export async function stopProcess(child: ChildProcess, signal: NodeJS.Signals = 'SIGKILL'): Promise<number | null> {
  if (child.exitCode !== null || child.signalCode !== null) return child.exitCode;
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  child.kill(signal);
  return exited;
}

export async function waitFor(check: () => Promise<boolean>, what: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

export const API_URL = 'http://localhost:3100';
export const startApi = () => startProcess('api/dist/index.js', { PORT: '3100', WEB_CONCURRENCY: '1' });

export const postBatch = (events: unknown, headers: Record<string, string> = {}) =>
  fetch(`${API_URL}/event/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-write-key': WRITE_KEY, ...headers },
    body: JSON.stringify(events),
  });

// Makes the broker drop the connections of our services, like a restart does.
export async function dropBrokerConnections(names: string[]): Promise<void> {
  const headers = { Authorization: rabbitManagement.auth, 'X-Reason': 'test' };
  const remaining = new Set(names);
  await waitFor(async () => {
    const res = await fetch(`${rabbitManagement.url}/connections`, { headers });
    const connections = (await res.json()) as { name: string; client_properties?: { connection_name?: string } }[];
    for (const c of connections) {
      const label = c.client_properties?.connection_name;
      if (!label || !remaining.has(label)) continue;
      await fetch(`${rabbitManagement.url}/connections/${encodeURIComponent(c.name)}`, { method: 'DELETE', headers });
      remaining.delete(label);
    }
    return remaining.size === 0;
  }, `broker connections of ${names.join(', ')}`);
}
