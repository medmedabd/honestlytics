import type { QueuedEvent } from '@honestlytics/shared';
import pool from '../config/postgres';

// One statement for the whole batch. Returns the ids that were not stored yet;
// the primary key decides, whatever was delivered twice.
export async function insertEvents(events: QueuedEvent[]): Promise<Set<string>> {
  const { rows } = await pool.query<{ event_id: string }>(
    `INSERT INTO events (
       event_id, site_id, event_name, distinct_id, session_id, user_id,
       client_timestamp, server_timestamp, page, html_element, sdk_version,
       device_properties, properties
     )
     SELECT
       event_id, site_id, event_name, distinct_id, session_id, user_id,
       client_timestamp, server_timestamp, page, html_element, sdk_version,
       device_properties, properties
     FROM jsonb_to_recordset($1::jsonb) AS e (
       event_id uuid, site_id uuid, event_name text, distinct_id text, session_id uuid, user_id text,
       client_timestamp timestamptz, server_timestamp timestamptz, page text, html_element text, sdk_version text,
       device_properties jsonb, properties jsonb
     )
     ORDER BY event_id -- same lock order in every consumer, so no deadlocks
     ON CONFLICT (event_id) DO NOTHING
     RETURNING event_id`,
    [JSON.stringify(events)],
  );
  return new Set(rows.map((r) => r.event_id));
}
