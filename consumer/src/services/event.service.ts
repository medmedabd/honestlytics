import type { ConfirmChannel, Message } from 'amqplib';
import { EventSchema } from "../validators/event.validator";
import redis from "../config/redis";
import { safeAck, safeNack } from "../utils/rabbitmq.utils";
import { createEvent } from '../repositories/event.repository';
import { incrementAggregationCounters } from '../aggregation/increment'

const MAX_ATTEMPTS = 5;
export const DEAD_QUEUE = process.env.RABBITMQ_DEAD_QUEUE ?? 'events.dead';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const DEDUP_TTL_SECONDS = 86_400;
const dedupKey = (eventId: string) => `hnly:dedup:${eventId}`;

// Failure path: requeue. After MAX_ATTEMPTS the message goes to a dead
// queue (kept for inspection/replay) instead of looping forever.
const handleFailure = async (
    channel: ConfirmChannel,
    msg: Message,
    eventId: string | null,
): Promise<void> => {
    try {
        const attempts = eventId ? await redis.incr(`hnly:retry:${eventId}`) : MAX_ATTEMPTS;
        if (eventId && attempts === 1) await redis.expire(`hnly:retry:${eventId}`, 3600);

        if (attempts >= MAX_ATTEMPTS) {
            console.error(`Event ${eventId ?? '(unparsed)'} failed ${attempts} times, moving to ${DEAD_QUEUE}`);
            channel.sendToQueue(DEAD_QUEUE, msg.content, { persistent: true });
            await channel.waitForConfirms(); // only ack once the copy is safe
            safeAck(channel, msg);
            return;
        }

        await wait(Math.min(attempts * 1000, 5000)); // back off so a DB outage isn't hot-looped
    } catch (err) {
        // Redis/broker trouble while handling a failure: still requeue so nothing is lost.
        console.error('Failure handler error:', err);
    }
    safeNack(channel, msg);
};

export const insertEvent = async (
    channel: ConfirmChannel,
    msg: Message,
): Promise<void> => {
    let eventId: string | null = null;

    try {
        let parsed: unknown;
        try {
            parsed = JSON.parse(msg.content.toString());
        } catch {
            console.error('Unparseable message, dropping');
            safeAck(channel, msg);
            return;
        }

        const result = EventSchema.safeParse(parsed);

        if (!result.success) {
            console.error('Invalid event schema:', result.error);
            safeAck(channel, msg); // drop invalid, don't requeue
            return;
        }

        const eventContent = result.data;
        eventId = eventContent.event_id;

        // Fast path only. The key is written after the insert, so a hit means
        // the event is stored. A miss proves nothing: the primary key decides.
        if (await redis.exists(dedupKey(eventId))) {
            safeAck(channel, msg);
            return;
        }

        const inserted = await createEvent(eventContent);

        // Only a new row is counted, so redeliveries can't inflate the metrics.
        // A crash right here loses the increment, not the event, and the nightly
        // reconciliation recounts from the events table.
        if (inserted) {
            try {
                await incrementAggregationCounters({
                    site_id: eventContent.site_id,
                    event_name: eventContent.event_name,
                    distinct_id: eventContent.distinct_id,
                    session_id: eventContent.session_id ?? null,
                    client_timestamp: eventContent.client_timestamp,
                });
            } catch (aggErr) {
                console.error('[aggregation] increment failed, will reconcile:', aggErr);
            }
        }

        // The event is safe at this point; losing the key only costs a fast path.
        await redis.set(dedupKey(eventId), '1', 'EX', DEDUP_TTL_SECONDS).catch(() => undefined);
        safeAck(channel, msg)
    } catch (err) {
        console.error('Error processing message:', err);
        await handleFailure(channel, msg, eventId);
    }
};
