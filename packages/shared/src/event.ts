import { z } from 'zod';

// The one definition of an event. The API rejects what the consumer could not
// store, so a 202 is never followed by a silent drop.

export const MAX_BATCH = 100;

// Postgres text and jsonb cannot hold NUL characters.
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !s.includes('\u0000'), 'must not contain NUL characters');

const json = z
  .record(z.string(), z.unknown())
  .refine((o) => !JSON.stringify(o).includes('\\u0000'), 'must not contain NUL characters');

export const IncomingEventSchema = z.object({
  event_id: z.uuid(),
  site_id: z.uuid(),
  event_name: text(128).min(1),
  distinct_id: text(256).min(1),
  session_id: z.uuid().nullish(),
  user_id: text(256).nullish(),
  client_timestamp: z.iso.datetime({ offset: true }).nullish(),
  page: text(2048).nullish(),
  html_element: text(1024).nullish(),
  sdk_version: text(32).nullish(),
  device_properties: json.nullish(),
  properties: json.nullish(),
});

export const QueuedEventSchema = IncomingEventSchema.extend({
  client_timestamp: z.iso.datetime({ offset: true }),
  server_timestamp: z.iso.datetime({ offset: true }),
});

export type IncomingEvent = z.infer<typeof IncomingEventSchema>;
export type QueuedEvent = z.infer<typeof QueuedEventSchema>;
