import type { ConfirmChannel, Message } from 'amqplib';
import { keepChannel } from '@honestlytics/shared';
import { DEAD_QUEUE } from '../services/batch.service';
import { Batcher } from './batcher';

const url = process.env.RABBITMQ_URL ?? 'amqp://localhost:5672';
const queue = process.env.RABBITMQ_QUEUE ?? 'events';
const batchSize = Number(process.env.BATCH_SIZE) || 500;

export interface Worker {
  stop(): Promise<void>;
}

export function startWorker(): Worker {
  let finish: () => Promise<void> = async () => undefined;

  const link = keepChannel({
    url,
    name: 'honestlytics-consumer',
    onChannel: async (channel: ConfirmChannel) => {
      await channel.assertQueue(queue, { durable: true });
      await channel.assertQueue(DEAD_QUEUE, { durable: true });
      await channel.prefetch(batchSize * 2); // one batch being written, one filling up

      const batcher = new Batcher(channel, batchSize);
      const { consumerTag } = await channel.consume(queue, (msg: Message | null) => {
        if (msg) batcher.add(msg);
        // The broker cancelled us (queue deleted). Start over on a new channel.
        else void channel.close().catch(() => undefined);
      });

      finish = async () => {
        await channel.cancel(consumerTag).catch(() => undefined); // no new messages
        await batcher.finish();
      };
    },
  });

  return {
    async stop() {
      await finish().catch(() => undefined);
      await link.close(); // flushes the acks
    },
  };
}
