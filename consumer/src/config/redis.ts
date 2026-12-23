import Redis from 'ioredis';

const url = process.env.REDIS_URL ?? 'redis://localhost:6379';

const redis = new Redis(url, {
  // Fail fast while Redis is down: events are still stored, and the metrics are
  // reconciled later.
  maxRetriesPerRequest: 1,
  retryStrategy: (times) => Math.min(times * 50, 2000),
});

redis.on('connect', () => console.log('Redis connected'));
redis.on('error', (err) => console.error('Redis Error', err.message));

export default redis;
