import 'dotenv/config';
import cluster from 'cluster';
import os from 'os';
import { createApp } from './app';
import { connectQueue } from './config/channel';
import pool from './config/postgres';
import redis from './config/redis';

let stopping = false;

function startPrimary(): void {
  const workers = Number(process.env.WEB_CONCURRENCY) || Math.min(os.cpus().length, 4);
  console.log(`Primary ${process.pid} running, forking ${workers} workers`);
  for (let i = 0; i < workers; i++) cluster.fork();

  cluster.on('exit', (worker, code, signal) => {
    if (stopping) return;
    console.warn(`Worker ${worker.process.pid} died (${signal || code}), restarting`);
    cluster.fork();
  });

  const stop = () => {
    stopping = true;
    for (const worker of Object.values(cluster.workers ?? {})) worker?.process.kill('SIGTERM');
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

function startWorker(): void {
  const port = process.env.PORT || 3000;
  const queue = connectQueue();
  const server = createApp().listen(port, () => {
    console.log(`Worker ${process.pid} running on port ${port}`);
  });

  // Finish the requests in progress, then let go of the connections.
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => {
      redis.disconnect();
      void Promise.allSettled([queue.close(), pool.end()]).then(() => process.exit(0));
    });
    server.closeIdleConnections();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (cluster.isPrimary) startPrimary();
else startWorker();
