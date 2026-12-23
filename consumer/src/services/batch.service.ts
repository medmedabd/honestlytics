import type { ConfirmChannel, Message } from 'amqplib';
import { QueuedEventSchema, type QueuedEvent } from '@honestlytics/shared';
import { DatabaseError } from 'pg';
import { incrementCounters } from '../aggregation/increment';
import { insertEvents } from '../repositories/event.repository';
import { findStored, markStored } from './dedup';

export const DEAD_QUEUE = process.env.RABBITMQ_DEAD_QUEUE ?? 'events.dead';

interface Item {
  msg: Message;
  event: QueuedEvent;
}

// Postgres error classes 22 (bad data) and 23 (constraint violation, such as an
// unknown site): retrying can never succeed.
const isPermanent = (err: unknown): err is DatabaseError =>
  err instanceof DatabaseError && /^2[23]/.test(err.code ?? '');

// Every message ends up in exactly one of three places: stored and acked, in the
// dead queue and acked, or unacked. Throws on a transient failure (Postgres down,
// for example); the messages not acked by then are the caller's to requeue.
export async function processBatch(
  channel: ConfirmChannel,
  messages: Message[],
  ack: (msg: Message) => void,
): Promise<void> {
  const items: Item[] = [];
  const dead: { msg: Message; reason: string }[] = [];

  for (const msg of messages) {
    const parsed = parse(msg);
    if (typeof parsed === 'string') dead.push({ msg, reason: parsed });
    else items.push({ msg, event: parsed });
  }

  const stored = await findStored(items.map((i) => i.event.event_id));
  const fresh: Item[] = [];
  for (const item of items) {
    if (stored.has(item.event.event_id)) ack(item.msg);
    else fresh.push(item);
  }

  if (dead.length > 0) await deadLetter(channel, dead, ack);
  if (fresh.length > 0) await store(channel, fresh, ack);
}

async function store(channel: ConfirmChannel, items: Item[], ack: (msg: Message) => void): Promise<void> {
  let inserted: Set<string>;
  try {
    inserted = await insertEvents(items.map((i) => i.event));
  } catch (err) {
    if (!isPermanent(err)) throw err;
    // One bad event fails the whole statement. Halve until it is alone.
    if (items.length === 1) {
      await deadLetter(channel, [{ msg: items[0]!.msg, reason: err.message }], ack);
      return;
    }
    const middle = Math.ceil(items.length / 2);
    await store(channel, items.slice(0, middle), ack);
    await store(channel, items.slice(middle), ack);
    return;
  }

  // Only new rows are counted, so redeliveries can't inflate the metrics. A crash
  // right here loses increments, not events: the nightly reconciliation recounts
  // from the events table.
  const counted: QueuedEvent[] = [];
  for (const { event } of items) {
    if (inserted.delete(event.event_id)) counted.push(event); // once per id
  }
  if (counted.length > 0) {
    await incrementCounters(counted).catch((err: Error) =>
      console.error('[aggregation] increment failed, will reconcile:', err.message),
    );
  }

  await markStored(items.map((i) => i.event.event_id));
  for (const { msg } of items) ack(msg);
}

function parse(msg: Message): QueuedEvent | string {
  let body: unknown;
  try {
    body = JSON.parse(msg.content.toString());
  } catch {
    return 'not JSON';
  }
  const result = QueuedEventSchema.safeParse(body);
  return result.success ? result.data : `invalid event: ${result.error.message}`;
}

// Keeps messages for inspection and replay instead of dropping them. They are
// acked only once the broker has confirmed the copies.
async function deadLetter(
  channel: ConfirmChannel,
  dead: { msg: Message; reason: string }[],
  ack: (msg: Message) => void,
): Promise<void> {
  for (const { msg, reason } of dead) {
    console.error(`[dead-letter] ${reason}`);
    channel.sendToQueue(DEAD_QUEUE, msg.content, { persistent: true, headers: { 'x-reason': reason.slice(0, 500) } });
  }
  await channel.waitForConfirms();
  for (const { msg } of dead) ack(msg);
}
