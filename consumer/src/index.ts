import 'dotenv/config';
import pool from './config/postgres';
import redis from './config/redis';
import { startCronJobs } from './cron/cron';
import { startWorker } from './workers/event.worker';

const worker = startWorker();
startCronJobs(redis, pool);

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  console.log('Shutting down, finishing messages in flight');
  await worker.stop();
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
