import { createHash } from 'crypto';
import pool from '../config/postgres';

const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 10_000; // made-up keys must not fill the memory

const cache = new Map<string, { siteId: string | null; expiresAt: number }>();

// Cached, because every ingestion request needs it. When Postgres is down the
// expired entry is still used: known sites keep sending while the queue buffers.
export async function siteIdForWriteKey(writeKey: string): Promise<string | null> {
  const cached = cache.get(writeKey);
  if (cached && cached.expiresAt > Date.now()) return cached.siteId;

  let siteId: string | null;
  try {
    const { rows } = await pool.query<{ id: string }>('SELECT id FROM sites WHERE write_key = $1 AND is_active', [writeKey]);
    siteId = rows[0]?.id ?? null;
  } catch (err) {
    if (cached) return cached.siteId;
    throw err;
  }
  if (cache.size >= CACHE_MAX_ENTRIES) cache.clear();
  cache.set(writeKey, { siteId, expiresAt: Date.now() + CACHE_TTL_MS });
  return siteId;
}

export async function siteIdForReadKey(readKey: string): Promise<string | null> {
  const hash = createHash('sha256').update(readKey).digest('hex');
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM sites WHERE read_key_hash = $1 AND is_active', [hash]);
  return rows[0]?.id ?? null;
}
