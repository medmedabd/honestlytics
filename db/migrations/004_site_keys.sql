-- write_key ships in the page source, so it only allows sending events.
-- The read key gives access to the numbers and is stored as a SHA-256 hash.
ALTER TABLE sites ADD COLUMN write_key VARCHAR(64) NOT NULL UNIQUE
    DEFAULT 'wk_' || replace(gen_random_uuid()::text, '-', '');
ALTER TABLE sites ADD COLUMN read_key_hash CHAR(64) UNIQUE;
