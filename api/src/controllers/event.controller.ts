import type { Request, Response } from 'express';
import { IncomingEventSchema, MAX_BATCH, type QueuedEvent } from '@honestlytics/shared';
import { z } from 'zod';
import { publishEvents } from '../config/channel';

async function ingest(items: unknown[], res: Response): Promise<void> {
  const receivedAt = new Date().toISOString();
  const events: QueuedEvent[] = [];

  // Validate everything before publishing anything.
  for (const [index, item] of items.entries()) {
    const result = IncomingEventSchema.safeParse(item);
    if (!result.success) {
      res.status(400).json({ error: 'invalid event', index, details: z.flattenError(result.error).fieldErrors });
      return;
    }
    if (result.data.site_id !== res.locals.siteId) {
      res.status(403).json({ error: 'the write key belongs to another site', index });
      return;
    }
    events.push({
      ...result.data,
      client_timestamp: result.data.client_timestamp ?? receivedAt,
      server_timestamp: receivedAt,
    });
  }

  try {
    await publishEvents(events);
  } catch (err) {
    // Part of a batch may be queued already. The client retries all of it and
    // the consumer ignores the event_ids it has seen.
    console.error('Publish failed:', (err as Error).message);
    res.status(503).set('Retry-After', '5').json({ error: 'queue unavailable, retry later' });
    return;
  }
  res.status(202).end();
}

export const addEvent = (req: Request, res: Response): Promise<void> => ingest([req.body], res);

export const batchEvents = async (req: Request, res: Response): Promise<void> => {
  const body: unknown = req.body;
  if (!Array.isArray(body)) {
    res.status(400).json({ error: 'body must be an array of events' });
    return;
  }
  if (body.length > MAX_BATCH) {
    res.status(413).json({ error: `batch exceeds the maximum of ${MAX_BATCH} events` });
    return;
  }
  await ingest(body, res);
};
