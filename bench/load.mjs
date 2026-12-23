// Sends events through the API and waits until every accepted one is in Postgres.
//   node bench/load.mjs --events=200000 --concurrency=16
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { parseArgs } from 'util';
import pg from 'pg';

if (existsSync('.env')) process.loadEnvFile('.env');
const { POSTGRES_USER = 'postgres', POSTGRES_PASSWORD = 'postgres', POSTGRES_DB = 'honestlytics' } = process.env;

const { values } = parseArgs({
  options: {
    events: { type: 'string', default: '100000' },
    concurrency: { type: 'string', default: '16' },
    url: { type: 'string', default: 'http://localhost:3000' },
    db: { type: 'string', default: `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:5432/${POSTGRES_DB}` },
    'site-id': { type: 'string', default: '09c0fbf1-9b11-4820-9152-95fc9f122c37' },
    'write-key': { type: 'string', default: 'wk_demo' },
  },
});
const BATCH = 100;
const run = `bench_${Date.now()}`;
const names = ['page_view', 'button_clicked', 'form_submit', 'scroll_depth'];
let left = Math.ceil(Number(values.events) / BATCH);
let accepted = 0;
let retried = 0;

const makeBatch = () => {
  const session_id = randomUUID();
  const distinct_id = randomUUID();
  return JSON.stringify(
    Array.from({ length: BATCH }, (_, i) => ({
      event_id: randomUUID(),
      site_id: values['site-id'],
      event_name: names[i % names.length],
      distinct_id,
      session_id,
      client_timestamp: new Date().toISOString(),
      page: `/page/${i % 20}`,
      html_element: 'button',
      sdk_version: run,
      device_properties: { browser: 'bench', screen: '1920x1080', timezone: 'UTC' },
      properties: { index: i },
    })),
  );
};

async function sender() {
  while (left-- > 0) {
    const body = makeBatch();
    for (;;) {
      const res = await fetch(`${values.url}/event/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-write-key': values['write-key'] },
        body,
      }).catch(() => ({ status: 0 }));
      if (res.status === 202) break;
      if (res.status >= 400 && res.status < 500) throw new Error(`rejected with ${res.status}`);
      retried++; // same event_ids, like the SDK does
      await new Promise((r) => setTimeout(r, 500));
    }
    accepted += BATCH;
  }
}

const db = new pg.Pool({ connectionString: values.db });
db.on('error', () => {}); // Postgres may be restarted on purpose during a run
let known = 0;
const count = async () => {
  try {
    known = Number((await db.query('SELECT COUNT(*) FROM events WHERE sdk_version = $1', [run])).rows[0].count);
  } catch {
    // keep the last value and ask again
  }
  return known;
};

const start = performance.now();
await Promise.all(Array.from({ length: Number(values.concurrency) }, sender));
const acceptedIn = (performance.now() - start) / 1000;

let stored = await count();
let lastProgress = Date.now();
while (stored < accepted && Date.now() - lastProgress < 60_000) {
  await new Promise((r) => setTimeout(r, 250));
  const now = await count();
  if (now > stored) lastProgress = Date.now();
  stored = now;
}
const storedIn = (performance.now() - start) / 1000;
await db.end();

const rate = (n, s) => `${Math.round(n / s).toLocaleString('en-US')} events/s`;
console.log(`accepted  ${accepted}  in ${acceptedIn.toFixed(1)}s  ${rate(accepted, acceptedIn)}  (${retried} batches retried)`);
console.log(`stored    ${stored}  in ${storedIn.toFixed(1)}s  ${rate(stored, storedIn)}  end to end`);
console.log(`lost      ${accepted - stored}`);
process.exitCode = stored === accepted ? 0 : 1;
