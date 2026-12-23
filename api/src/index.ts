import 'dotenv/config';
import cluster from 'cluster';
import os from 'os';
import { createApp } from './app';
import createRabbitMQChannel from './config/rabbitmq';
import { setChannel } from './config/channel';

const startWorker = async () => {
  const port = process.env.PORT || 3000;
  setChannel(await createRabbitMQChannel());
  createApp().listen(port, () => {
    console.log(`Worker ${process.pid} running on port ${port}`);
  });
};

if (cluster.isPrimary) {
  const workers = Number(process.env.WEB_CONCURRENCY) || Math.min(os.cpus().length, 4);
  console.log(`Primary ${process.pid} running, forking ${workers} workers`);
  for (let i = 0; i < workers; i++) cluster.fork();

  cluster.on('exit', (worker, code, signal) => {
    console.warn(`Worker ${worker.process.pid} died (${signal || code}), restarting`);
    cluster.fork();
  });
} else {
  void startWorker();
}
