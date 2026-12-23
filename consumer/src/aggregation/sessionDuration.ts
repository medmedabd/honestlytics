import type { Pool } from 'pg';

// Recomputes one day from the raw events, so it can run any number of times.
export async function computeSessionDuration(db: Pool, day: string): Promise<void> {
  await db.query(
    `INSERT INTO agg_session_duration_daily (site_id, bucket_date, duration_sum, session_count)
     SELECT site_id, $1::date, SUM(duration_ms)::bigint, COUNT(*)
     FROM (
       SELECT site_id,
              EXTRACT(EPOCH FROM (MAX(client_timestamp) - MIN(client_timestamp))) * 1000 AS duration_ms
       FROM events
       WHERE client_timestamp >= $1::timestamptz
         AND client_timestamp < $1::timestamptz + INTERVAL '1 day'
         AND session_id IS NOT NULL
       GROUP BY site_id, session_id
     ) s
     GROUP BY site_id
     ON CONFLICT (site_id, bucket_date)
     DO UPDATE SET duration_sum = EXCLUDED.duration_sum, session_count = EXCLUDED.session_count`,
    [day],
  );
}
