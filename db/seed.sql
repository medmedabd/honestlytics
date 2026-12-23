-- Demo site used by the SDK demo page and the README examples. Its keys are
-- public: never seed it (SEED_DEMO=true) outside local development.
INSERT INTO sites (id, domain, name, is_active, write_key, read_key_hash)
VALUES (
    '09c0fbf1-9b11-4820-9152-95fc9f122c37',
    'test.honestlytics.dev',
    'Test Site',
    true,
    'wk_demo',
    encode(sha256('rk_demo'), 'hex')
)
ON CONFLICT (id) DO UPDATE
SET write_key = EXCLUDED.write_key, read_key_hash = EXCLUDED.read_key_hash;
