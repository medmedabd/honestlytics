import type { ConfirmChannel, Message } from 'amqplib';
import { QueuedEventSchema, type QueuedEvent } from '@honestlytics/shared';
import redis from '../config/redis';
import { incrementAggregationCounters } from '../aggregation/increment';
import { createEvent } from '../repositories/event.repository';
import { safeAck, safeNack } from '../utils/rabbitmq.utils';

export const DEAD_QUEUE = process.env.RABBITMQ_DEAD_QUEUE ?? 'events.dead';
const MAX_ATTEMPTS = 5;
const DEDUP_TTL_SECONDS = 86_400;

const dedupKey = (eventId: string) => `hnly:dedup:${eventId}`;
const retryKey = (eventId: string) => `hnly:retry:${eventId}`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Postgres error classes 22 (bad data) and 23 (constraint violation, such as an
// unknown site): retrying can never succeed.
const isPermanent = (err: unknown): boolean => /^2[23]/.test((err as { code?: string }).code ?? '');

// Keeps the message for inspection and replay instead of dropping it. It is
// acked only once the broker has confirmed the copy.
async function deadLetter(channel: ConfirmChannel, msg: Message, reason: string): Promise<void> {
  console.error(`[dead-letter] ${reason}`);
  try {
    channel.sendToQueue(DEAD_QUEUE, msg.content, { persistent: true, headers: { 'x-reason': reason.slice(0, 500) } });
    await channel.waitForConfirms();
    safeAck(channel, msg);
  } catch (err) {
    console.error('[dead-letter] failed, requeueing:', err);
    safeNack(channel, msg);
  }
}

// Transient failure: back off so an outage isn't hot-looped, then requeue.
async function retryLater(channel: ConfirmChannel, msg: Message, eventId: string, err: unknown): Promise<void> {
  let attempts = 1;
  try {
    attempts = await redis.incr(retryKey(eventId));
    await redis.expire(retryKey(eventId), 3600);
  } catch {
    // Redis is down as well: keep requeueing, nothing is lost.
  }
  if (attempts >= MAX_ATTEMPTS) {
    await deadLetter(channel, msg, `failed ${attempts} times: ${(err as Error).message}`);
    return;
  }
  console.error(`Event ${eventId} failed (attempt ${attempts}):`, (err as Error).message);
  await wait(attempts * 1000);
  safeNack(channel, msg);
}

function parse(msg: Message): { event: QueuedEvent } | { reason: string } {
  let body: unknown;
  try {
    body = JSON.parse(msg.content.toString());
  } catch {
    return { reason: 'not JSON' };
  }
  const result = QueuedEventSchema.safeParse(body);
  return result.success ? { event: result.data } : { reason: `invalid event: ${result.error.message}` };
}

export async function insertEvent(channel: ConfirmChannel, msg: Message): Promise<void> {
  const parsed = parse(msg);
  if ('reason' in parsed) {
    await deadLetter(channel, msg, parsed.reason);
    return;
  }
  const { event } = parsed;

  try {
    // Fast path only. The key is written after the insert, so a hit means the
    // event is stored. A miss proves nothing: the primary key decides.
    if (await redis.exists(dedupKey(event.event_id)).catch(() => 0)) {
      safeAck(channel, msg);
      return;
    }

    const inserted = await createEvent(event);

    // Only a new row is counted, so redeliveries can't inflate the metrics.
    // A crash right here loses the increment, not the event, and the nightly
    // reconciliation recounts from the events table.
    if (inserted) {
      await incrementAggregationCounters(event).catch((err) =>
        console.error('[aggregation] increment failed, will reconcile:', err),
      );
    }

    // The event is safe at this point; losing the key only costs a fast path.
    await redis.set(dedupKey(event.event_id), '1', 'EX', DEDUP_TTL_SECONDS).catch(() => undefined);
    safeAck(channel, msg);
  } catch (err) {
    if (isPermanent(err)) await deadLetter(channel, msg, (err as Error).message);
    else await retryLater(channel, msg, event.event_id, err);
  }
}
