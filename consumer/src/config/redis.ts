import Redis from 'ioredis';

const url = process.env.REDIS_URL ?? 'redis://localhost:6379';

// Redis only holds shortcuts and counters that can be recounted. While it is down
// commands fail at once instead of queueing, so storing events keeps its speed.
const redis = new Redis(url, {
  enableOfflineQueue: false,
  commandTimeout: 5_000,
  retryStrategy: (times) => Math.min(times * 50, 2000),
});

redis.on('ready', () => console.log('Redis connected'));
redis.on('error', (err) => console.error('Redis error:', err.message));

// Resolves once connected, or after the timeout: starting without Redis is fine.
export async function waitForRedis(timeoutMs = 5_000): Promise<void> {
  if (redis.status === 'ready') return;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    new Promise((resolve) => redis.once('ready', resolve)),
    new Promise((resolve) => (timer = setTimeout(resolve, timeoutMs))),
  ]);
  clearTimeout(timer);
}

export default redis;
