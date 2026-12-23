import type { QueuedEvent } from '@honestlytics/shared';
import pool from '../config/postgres';

// Returns false when the event was already stored.
export async function createEvent(event: QueuedEvent): Promise<boolean> {
  const { rowCount } = await pool.query(
    `INSERT INTO events (
       event_id, site_id, event_name, distinct_id, session_id, user_id,
       client_timestamp, server_timestamp, page, html_element, sdk_version,
       device_properties, properties
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (event_id) DO NOTHING`,
    [
      event.event_id,
      event.site_id,
      event.event_name,
      event.distinct_id,
      event.session_id ?? null,
      event.user_id ?? null,
      event.client_timestamp,
      event.server_timestamp,
      event.page ?? null,
      event.html_element ?? null,
      event.sdk_version ?? null,
      event.device_properties ?? null,
      event.properties ?? null,
    ],
  );
  return rowCount === 1;
}
