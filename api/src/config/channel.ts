import type { ConfirmChannel } from 'amqplib';
import { keepChannel, type RabbitLink } from '@honestlytics/shared';

const url = process.env.RABBITMQ_URL ?? 'amqp://localhost:5672';
const queue = process.env.RABBITMQ_QUEUE ?? 'events';
const CONFIRM_TIMEOUT_MS = 10_000;

let channel: ConfirmChannel | undefined;

export const connectQueue = (): RabbitLink =>
  keepChannel({
    url,
    name: 'honestlytics-api',
    onChannel: async (ch) => {
      await ch.assertQueue(queue, { durable: true });
      channel = ch;
    },
    onDown: () => {
      channel = undefined;
    },
  });

export const isQueueUp = (): boolean => channel !== undefined;

// Resolves only once the broker has confirmed every message, so a 202 means the
// events are safely queued. Rejects while the broker is down: the caller answers
// 503 and the SDK retries.
export async function publishEvents(events: object[]): Promise<void> {
  const ch = channel;
  if (!ch) throw new Error('RabbitMQ is not connected');

  const confirms = events.map(
    (event) =>
      new Promise<void>((resolve, reject) => {
        ch.sendToQueue(queue, Buffer.from(JSON.stringify(event)), { persistent: true }, (err) =>
          err ? reject(err) : resolve(),
        );
      }),
  );

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('RabbitMQ confirm timed out')), CONFIRM_TIMEOUT_MS);
  });
  try {
    await Promise.race([Promise.all(confirms), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
