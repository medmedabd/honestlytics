# Architecture

How Honestlytics works and why. It describes what the code does today.

## The path of an event

1. **SDK** queues events in memory and sends batches. Each event gets its `event_id` in the browser, so a retry carries the same id.
2. **API** checks the write key and validates every event against the shared schema. It publishes the batch as persistent messages and answers `202` once RabbitMQ has confirmed all of them.
3. **RabbitMQ** absorbs spikes and outages behind it.
4. **Consumer** collects up to 500 messages, inserts them in one statement, updates the live counters in Redis, then acknowledges.
5. **Jobs** move finished hours from Redis to aggregate tables and recount them from the raw events every night.

## Decisions

### At-least-once delivery, exactly-once storage

Messages can be delivered twice: after a crash, a lost connection, or an SDK retry. Storage makes the repeats harmless: `event_id` is the primary key and the insert is `ON CONFLICT DO NOTHING`.

`RETURNING event_id` tells which rows are new. Only those are counted, so a redelivery can't inflate a metric.

### Redis dedup is a shortcut, not the authority

Redis remembers stored ids for a day, so most repeats never reach Postgres.

The order matters. The first version wrote the Redis key **before** the insert. When the consumer died in between, the redelivered event looked like a duplicate and was dropped: killing the consumer during a 10,000 event load lost about 40 events. Now the key is written after the insert. A hit proves the event is stored; a miss proves nothing, and the primary key decides.

The cost is one key per event for 24 hours. The shortcut can be removed without affecting correctness.

### One schema for both sides

The API and the consumer validate with the same schema (`packages/shared`). If the API were more lenient, it would accept events that the consumer has to refuse, and the client would believe they were stored.

### Failures are either permanent or transient

- **Permanent:** bad data or a violated constraint (Postgres error classes 22 and 23), or a message that isn't a valid event. It goes to `events.dead` with the reason in the `x-reason` header. A batch that fails this way is halved until the bad event is alone.
- **Transient:** everything else. The messages are requeued with backoff for as long as it takes. There is no attempt limit, because an outage would then push good events into the dead queue.

### Live counters plus reconciliation

Counting raw events on every query doesn't scale, and updating aggregate rows per event creates hot rows. So counters live in Redis and are drained once a minute, for hours that are over.

Redis and Postgres can't be updated atomically, so a crash can lose an increment. The raw events are the source of truth: every night the last two days are recounted from them.

Reconciliation discards the counters still waiting for the hours it recounts and holds the drain's lock meanwhile. Otherwise the same events would be counted once by the recount and again by the next drain. An event for a past hour that arrives in the middle of a recount can still be off by one until the next night.

### Unique users are merged, not added

Someone who visits on seven days is one user, not seven. Each day's HyperLogLog is stored in Postgres next to its count, and a range is answered by merging them in Redis. If one is missing, the raw events are counted instead.

### Jobs have their own locks

Every consumer runs the scheduler, and a Redis lock lets one of them do the work. Each job has its own lock: with a shared one, the minute job blocked the midnight job, because both fire in the same second. A lock carries a token, so an instance that outlived its lock can't release someone else's.

### Two kinds of keys

- The **write key** is public by nature: it is in the page source. It only allows sending events for its own site. Valid keys are cached, so known sites can keep sending while Postgres is down.
- The **read key** gives access to the numbers. Only its SHA-256 hash is stored.

### Page close

A page that is closing can't wait for a CORS preflight, so the last events are sent with `sendBeacon` as `text/plain`, split to fit the browser's 64 KiB limit. Beacons can't carry headers; the write key goes in the query string.

## Time

Everything is bucketed in UTC by `client_timestamp`, the moment the event happened, so events sent late count in the right hour. A wrong clock on the device therefore puts events in the wrong bucket. `server_timestamp` is stored to make that visible.

## Data

| Table | Content |
| --- | --- |
| `sites` | Registered sites and their keys |
| `events` | Raw events, the source of truth |
| `agg_pageviews_hourly`, `agg_events_hourly`, `agg_sessions_hourly` | Counts per hour |
| `agg_unique_users_daily` | Estimate and HyperLogLog per day |
| `agg_session_duration_daily` | Sum and number of sessions per day |
| `schema_migrations` | Applied migrations |

| Redis key | Content | Lifetime |
| --- | --- | --- |
| `hnly:{site}:{metric}:{name}:{hour}` | Live counter | Until drained |
| `hnly:{site}:uu:{day}` | HyperLogLog of users | 72 h |
| `hnly:{site}:seen_sessions:{day}` | Sessions already counted | 48 h |
| `hnly:dedup:{event_id}` | Stored event | 24 h |
| `hnly:lock:{job}` | Job lock | Until released or expired |

## Limits

- RabbitMQ and Postgres are single nodes. Confirmed events survive a restart, not the loss of a disk.
- `events` is not partitioned and has no retention.
- There is no rate limiting. Put a proxy or CDN in front of a public deployment.
