import { randomUUID } from 'crypto';
import type { Redis } from 'ioredis';

// Delete the lock only if we still own it: after the TTL expires another
// instance may hold it.
const RELEASE_SCRIPT = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
  end
  return 0
`;

// Runs fn if nobody else holds the named lock. Returns false when skipped.
// Each job has its own name: jobs that fire in the same minute must not block
// one another.
export async function withLock(
  redis: Redis,
  name: string,
  ttlSeconds: number,
  fn: () => Promise<void>,
): Promise<boolean> {
  const key = `hnly:lock:${name}`;
  const token = randomUUID();
  if ((await redis.set(key, token, 'EX', ttlSeconds, 'NX')) !== 'OK') return false;
  try {
    await fn();
  } finally {
    await redis.eval(RELEASE_SCRIPT, 1, key, token);
  }
  return true;
}
