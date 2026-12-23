-- Demo site used by the SDK demo page and the README examples.
INSERT INTO sites (id, domain, name, is_active)
VALUES ('09c0fbf1-9b11-4820-9152-95fc9f122c37', 'test.honestlytics.dev', 'Test Site', true)
ON CONFLICT (id) DO NOTHING;
