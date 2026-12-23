import type { ConfirmChannel, Message } from 'amqplib';
import { processBatch } from '../services/batch.service';

const MAX_WAIT_MS = 10;
const MAX_BACKOFF_MS = 10_000;

// Collects deliveries of one channel into batches and processes one batch at a
// time. Under load the next batch fills up while the current one is written; when
// it is quiet, an event waits at most MAX_WAIT_MS.
export class Batcher {
  private buffer: Message[] = [];
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private failures = 0;

  constructor(
    private readonly channel: ConfirmChannel,
    private readonly maxSize: number,
  ) {}

  add(msg: Message): void {
    this.buffer.push(msg);
    if (this.buffer.length >= this.maxSize) this.start();
    else this.timer ??= setTimeout(() => this.start(), MAX_WAIT_MS);
  }

  // Processes what is buffered. Call after the consumer has been cancelled.
  async finish(): Promise<void> {
    this.start();
    await this.running;
  }

  private start(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.running ??= this.run().finally(() => {
      this.running = undefined;
    });
  }

  private async run(): Promise<void> {
    while (this.buffer.length > 0) await this.process(this.buffer.splice(0, this.maxSize));
  }

  private async process(batch: Message[]): Promise<void> {
    const pending = new Set(batch);
    try {
      await processBatch(this.channel, batch, (msg) => {
        pending.delete(msg);
        this.settle(() => this.channel.ack(msg));
      });
      this.failures = 0;
    } catch (err) {
      // Transient, so never dead-lettered: events wait in RabbitMQ until the cause
      // is gone, however long it takes.
      const delay = Math.min(250 * 2 ** this.failures++, MAX_BACKOFF_MS);
      console.error(`[consumer] ${pending.size} events requeued in ${delay}ms:`, (err as Error).message);
      await new Promise((resolve) => setTimeout(resolve, delay));
      for (const msg of pending) this.settle(() => this.channel.nack(msg, false, true));
    }
  }

  // Throws when the channel is gone. The broker redelivers those messages then.
  private settle(action: () => void): void {
    try {
      action();
    } catch {
      // nothing to do
    }
  }
}
