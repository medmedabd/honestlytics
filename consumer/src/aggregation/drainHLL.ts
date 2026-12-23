import { Redis } from 'ioredis'
import { Pool } from 'pg'

// Writes one day of unique users. The Redis key stays until it expires, so running
// this again later also picks up late events.
export async function drainHLL(redis: Redis, db: Pool, day: string): Promise<void> {
    const pattern = `hnly:*:uu:${day.replace(/-/g, '')}`

    const keys = await redis.keys(pattern)
    if (keys.length === 0) return

    for (const key of keys) {
        const parts = key.split(':')
        if (parts.length !== 4) continue

        const siteId = parts[1]
        const approxCount = await redis.pfcount(key)

        await db.query(`
            INSERT INTO agg_unique_users_daily (site_id, bucket_date, approx_count)
            VALUES ($1, $2, $3)
            ON CONFLICT (site_id, bucket_date)
            DO UPDATE SET approx_count = EXCLUDED.approx_count
        `, [siteId, day, approxCount])
    }
}