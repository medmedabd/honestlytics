-- user_id is the site's own identifier for a logged-in user. It was a foreign
-- key to a users table that nothing ever wrote to, so no data is lost here.
ALTER TABLE events DROP COLUMN user_id;
ALTER TABLE events ADD COLUMN user_id VARCHAR(256);

-- Drop the unused tables, unless someone filled them by hand.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM sessions) AND NOT EXISTS (SELECT 1 FROM users) THEN
        DROP TABLE sessions;
        DROP TABLE users;
    END IF;
END $$;
