# Honestlytics

[![CI](https://github.com/medmedabd/honestlytics/actions/workflows/ci.yml/badge.svg)](https://github.com/medmedabd/honestlytics/actions/workflows/ci.yml)

A self-hosted event analytics pipeline: browser SDK, ingestion API, queue, storage, aggregation. Built from scratch to understand what it takes to run something like Mixpanel without losing or double-counting events.

```mermaid
flowchart LR
  SDK[Browser SDK] -->|batches, beacon on close| API[Ingestion API]
  API -->|publisher confirms| MQ[(RabbitMQ)]
  MQ -->|up to 500 per batch| C[Consumers]
  C -->|insert, primary key dedup| PG[(PostgreSQL)]
  C -->|live counters, HyperLogLog| R[(Redis)]
  R -->|drained every minute| PG
  PG --> Q[Analytics API]
  R --> Q
  MQ -.->|can never be stored| D[(Dead queue)]
```

## What it guarantees

**Once the API answers `202`, the event is stored exactly once.** It answers only after RabbitMQ has confirmed the event, and the consumer acknowledges only after the insert.

| When this happens | Result | Tested in |
| --- | --- | --- |
| A consumer is killed mid-load | Events are redelivered; the primary key drops repeats | `crash.test.ts` |
| RabbitMQ drops its connections | API answers 503 and the SDK retries; both services reconnect | `reconnect.test.ts` |
| Postgres fails | Events wait in RabbitMQ until it is back | `outage.test.ts` |
| Redis is down | Events are stored at normal speed; metrics are recounted at night | `outage.test.ts` |
| A batch contains an event that can't be stored | Only that event goes to the dead queue | `outage.test.ts` |
| Metrics and raw events disagree | Reconciliation recounts from the raw events | `metrics.test.ts` |

CI also runs the whole Docker stack under load while it kills the consumers and restarts Postgres and RabbitMQ, and fails if one accepted event is missing.

Not covered: losing the disk of the single RabbitMQ or Postgres node.

## Performance

Measured with `npm run bench`, from the HTTP request to the committed row. Two CPU cores shared by the load generator, the API, one consumer and all three services:

| Consumer | End to end |
| --- | --- |
| One insert per event | about 3,300 events/s |
| Batched inserts | about 10,000 events/s |

## Run it

Needs Docker with Compose.

```bash
git clone https://github.com/medmedabd/honestlytics.git
cd honestlytics
cp .env.example .env
docker compose up --build
```

- Demo page that uses the SDK: http://localhost:8081
- API: http://localhost:3000

Send an event to the demo site and look at it:

```bash
curl -i -X POST http://localhost:3000/event \
  -H "Content-Type: application/json" -H "x-write-key: wk_demo" \
  -d '{
    "event_id": "'"$(uuidgen | tr 'A-Z' 'a-z')"'",
    "site_id": "09c0fbf1-9b11-4820-9152-95fc9f122c37",
    "event_name": "button_clicked",
    "distinct_id": "abc-123"
  }'

docker exec honestlytics-postgres psql -U postgres -d honestlytics \
  -c "SELECT event_name, server_timestamp FROM events ORDER BY server_timestamp DESC LIMIT 5"
```

Scale out with `docker compose up --scale api=2 --scale consumer=3`.

## Use it on a site

Register the site. The read key is shown only once:

```bash
docker compose run --rm consumer node consumer/dist/scripts/create-site.js --domain=example.com
```

```html
<script src="honestlytics.js"></script>
<script>
  const analytics = new Honestlytics.Honestlytics({
    url: 'https://your-api',
    site_id: '…',
    write_key: 'wk_…',
  });
  analytics.track({ event_name: 'page_view' });
  analytics.track({ event_name: 'signup', user_id: '42', properties: { plan: 'pro' } });
</script>
```

The SDK sends batches, retries with backoff, sends what is left when the page closes, and drops only events the API rejects.

## Analytics API

All endpoints need the `x-read-key` header and `site_id`. `from` and `to` are UTC days, both included, at most 366 days apart; the default is the last week.

| Endpoint | Returns |
| --- | --- |
| `GET /analytics/summary` | Totals for the range |
| `GET /analytics/pageviews` | `page_view` events per hour |
| `GET /analytics/events` | Events per name and hour; filter with `event_name` |
| `GET /analytics/sessions` | New sessions per hour |
| `GET /analytics/unique-users` | Users per day, and distinct users over the range |
| `GET /analytics/session-duration` | Average duration per day |

Hourly numbers appear once the hour is over, session durations after midnight UTC. Unique users are HyperLogLog estimates (about 0.8% standard error).

```bash
curl -H "x-read-key: rk_demo" \
  "http://localhost:3000/analytics/summary?site_id=09c0fbf1-9b11-4820-9152-95fc9f122c37"
```

Recount any period from the raw events:

```bash
docker compose run --rm consumer node consumer/dist/scripts/reconcile.js --from=2026-05-01 --to=2026-05-07
```

## Develop

Needs Node 22+.

```bash
npm ci
docker compose up -d postgres redis rabbitmq
npm test               # unit and integration tests, on their own database and queues
npm run test:unit      # no services needed
npm run lint
npm run bench -- --events=200000   # needs the full stack
bash bench/chaos.sh                # same, while killing parts of it
```

```
api/               Ingestion and analytics HTTP API
consumer/          Queue consumer, aggregation jobs, migrations, CLI scripts
packages/shared/   Event schema and RabbitMQ connection, used by both
packages/sdk/      Browser SDK and its demo page
db/                SQL migrations and the demo seed
tests/             Unit and integration tests
bench/             Load generator and chaos run
```

The reasoning behind the design is in [ARCHITECTURE.md](./ARCHITECTURE.md).

## License

MIT
