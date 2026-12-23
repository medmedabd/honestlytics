-- Events stored before names were limited to 128 characters must not make the
-- nightly reconciliation fail.
ALTER TABLE agg_events_hourly ALTER COLUMN event_name TYPE VARCHAR;

-- Same columns as the UNIQUE constraints, which Postgres can scan backwards.
DROP INDEX IF EXISTS agg_pageviews_hourly_site_id_bucket_hour_idx;
DROP INDEX IF EXISTS agg_events_hourly_site_id_event_name_bucket_hour_idx;
DROP INDEX IF EXISTS agg_sessions_hourly_site_id_bucket_hour_idx;
DROP INDEX IF EXISTS agg_unique_users_daily_site_id_bucket_date_idx;
DROP INDEX IF EXISTS agg_session_duration_daily_site_id_bucket_date_idx;
