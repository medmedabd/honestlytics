import type { ConfirmChannel, Message } from 'amqplib';
import { keepChannel } from '@honestlytics/shared';
import { DEAD_QUEUE, insertEvent } from '../services/event.service';

const url = process.env.RABBITMQ_URL ?? 'amqp://localhost:5672';
const queue = process.env.RABBITMQ_QUEUE ?? 'events';
const PREFETCH = 100;

export interface Worker {
  stop(): Promise<void>;
}

export function startWorker(): Worker {
  const inFlight = new Set<Promise<void>>();
  let cancel: () => Promise<unknown> = async () => undefined;

  const link = keepChannel({
    url,
    name: 'honestlytics-consumer',
    onChannel: async (channel: ConfirmChannel) => {
      await channel.assertQueue(queue, { durable: true });
      await channel.assertQueue(DEAD_QUEUE, { durable: true });
      await channel.prefetch(PREFETCH);

      const { consumerTag } = await channel.consume(queue, (msg: Message | null) => {
        if (!msg) {
          // The broker cancelled us (queue deleted). Start over on a new channel.
          void channel.close().catch(() => undefined);
          return;
        }
        const work = insertEvent(channel, msg).finally(() => inFlight.delete(work));
        inFlight.add(work);
      });
      cancel = () => channel.cancel(consumerTag);
    },
  });

  return {
    async stop() {
      await cancel().catch(() => undefined); // no new messages
      await Promise.allSettled(inFlight); // finish and ack what we have
      await link.close();
    },
  };
}
