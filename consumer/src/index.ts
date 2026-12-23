import 'dotenv/config';
import pool from './config/postgres';
import redis, { waitForRedis } from './config/redis';
import { startCronJobs } from './cron/cron';
import { startWorker, type Worker } from './workers/event.worker';

let worker: Worker | undefined;
let stopping = false;

async function start(): Promise<void> {
  await waitForRedis(); // don't miss counting the first events
  if (stopping) return;
  worker = startWorker();
  startCronJobs(redis, pool);
}

async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log('Shutting down, finishing messages in flight');
  await worker?.stop();
  redis.disconnect();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
void start();
