import type { Request } from 'express';
import pool from '../config/postgres';
import { countUniqueUsers } from '../services/unique-users';
import type { AnalyticsQuery, AnalyticsResponse } from '../middleware/analytics.query';

const HOURS = `bucket_hour >= $2::timestamptz AND bucket_hour < $3::timestamptz + INTERVAL '1 day'`;
const DAYS = `bucket_date BETWEEN $2::date AND $3::date`;

const params = (q: AnalyticsQuery) => [q.site_id, q.from, q.to];

export async function getPageviews(_req: Request, res: AnalyticsResponse): Promise<void> {
  const { rows } = await pool.query(
    `SELECT bucket_hour AS hour, count FROM agg_pageviews_hourly
     WHERE site_id = $1 AND ${HOURS} ORDER BY hour`,
    params(res.locals.query),
  );
  res.json({ data: rows });
}

export async function getEvents(_req: Request, res: AnalyticsResponse): Promise<void> {
  const { query } = res.locals;
  const { rows } = await pool.query(
    `SELECT event_name, bucket_hour AS hour, count FROM agg_events_hourly
     WHERE site_id = $1 AND ${HOURS} AND ($4::text IS NULL OR event_name = $4)
     ORDER BY hour, count DESC`,
    [...params(query), query.event_name ?? null],
  );
  res.json({ data: rows });
}

export async function getSessions(_req: Request, res: AnalyticsResponse): Promise<void> {
  const { rows } = await pool.query(
    `SELECT bucket_hour AS hour, count FROM agg_sessions_hourly
     WHERE site_id = $1 AND ${HOURS} ORDER BY hour`,
    params(res.locals.query),
  );
  res.json({ data: rows });
}

export async function getUniqueUsers(_req: Request, res: AnalyticsResponse): Promise<void> {
  const { query } = res.locals;
  const [{ rows }, total] = await Promise.all([
    pool.query(
      `SELECT bucket_date::text, approx_count FROM agg_unique_users_daily
       WHERE site_id = $1 AND ${DAYS} ORDER BY bucket_date`,
      params(query),
    ),
    countUniqueUsers(query),
  ]);
  res.json({ data: rows, total });
}

export async function getSessionDuration(_req: Request, res: AnalyticsResponse): Promise<void> {
  const { rows } = await pool.query(
    `SELECT bucket_date::text, duration_sum, session_count,
            COALESCE(duration_sum / NULLIF(session_count, 0), 0) AS avg_duration_ms
     FROM agg_session_duration_daily
     WHERE site_id = $1 AND ${DAYS} ORDER BY bucket_date`,
    params(res.locals.query),
  );
  res.json({ data: rows });
}

export async function getSummary(_req: Request, res: AnalyticsResponse): Promise<void> {
  const { query } = res.locals;
  const [{ rows }, unique_users] = await Promise.all([
    pool.query(
      `SELECT
         (SELECT COALESCE(SUM(count), 0) FROM agg_pageviews_hourly WHERE site_id = $1 AND ${HOURS})::float8 AS pageviews,
         (SELECT COALESCE(SUM(count), 0) FROM agg_sessions_hourly WHERE site_id = $1 AND ${HOURS})::float8 AS sessions,
         (SELECT COALESCE(ROUND(SUM(duration_sum) / NULLIF(SUM(session_count), 0)), 0)
            FROM agg_session_duration_daily WHERE site_id = $1 AND ${DAYS})::float8 AS avg_duration_ms`,
      params(query),
    ),
    countUniqueUsers(query),
  ]);
  res.json({ data: { ...rows[0], unique_users } });
}
