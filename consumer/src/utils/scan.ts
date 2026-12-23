import type { Redis } from 'ioredis';

// SCAN instead of KEYS, which blocks Redis while it walks the whole keyspace.
export async function* scanKeys(redis: Redis, pattern: string): AsyncGenerator<string> {
  const seen = new Set<string>(); // SCAN may return a key twice
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 1000);
    cursor = next;
    for (const key of keys) {
      if (seen.has(key)) continue;
      seen.add(key);
      yield key;
    }
  } while (cursor !== '0');
}
