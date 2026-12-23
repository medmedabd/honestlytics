import amqp, { type ChannelModel, type ConfirmChannel } from 'amqplib';

export interface RabbitLink {
  close(): Promise<void>;
}

interface LinkOptions {
  url: string;
  name: string; // shown in the RabbitMQ management UI
  // Runs on every (re)connection: assert queues, start consuming, ...
  onChannel: (channel: ConfirmChannel) => Promise<void>;
  onDown?: () => void;
}

const MAX_DELAY_MS = 10_000;

// Keeps one confirm channel open for the life of the process. Any loss of the
// connection or the channel leads to a fresh connection, with backoff, until
// close() is called.
export function keepChannel({ url, name, onChannel, onDown }: LinkOptions): RabbitLink {
  let closed = false;
  let connection: ChannelModel | undefined;
  let wake: () => void = () => undefined;

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  const run = async (): Promise<void> => {
    let failures = 0;
    while (!closed) {
      try {
        const conn = await amqp.connect(url, { timeout: 10_000, clientProperties: { connection_name: name } });
        connection = conn;
        const down = new Promise<void>((resolve) => conn.once('close', () => resolve()));
        conn.on('error', (err) => console.error('[rabbitmq] connection error:', err.message));

        const channel = await conn.createConfirmChannel();
        channel.on('error', (err) => console.error('[rabbitmq] channel error:', err.message));
        // A channel can die on its own while the connection stays up.
        channel.once('close', () => void conn.close().catch(() => undefined));

        await onChannel(channel);
        console.log('[rabbitmq] connected');
        failures = 0;
        await down;
      } catch (err) {
        console.error('[rabbitmq] connect failed:', (err as Error).message);
        await connection?.close().catch(() => undefined);
      }
      connection = undefined;
      onDown?.();
      if (closed) return;
      const delay = Math.min(500 * 2 ** failures++, MAX_DELAY_MS);
      console.warn(`[rabbitmq] down, reconnecting in ${delay}ms`);
      await sleep(delay);
    }
  };

  const running = run();

  return {
    async close() {
      closed = true;
      wake();
      await connection?.close().catch(() => undefined);
      await running;
    },
  };
}
