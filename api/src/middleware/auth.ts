import type { NextFunction, Request, Response } from 'express';
import { siteIdForReadKey, siteIdForWriteKey } from '../services/sites';

export async function requireWriteKey(req: Request, res: Response, next: NextFunction): Promise<void> {
  // Beacons can't set headers, so the key may come in the query string. It is
  // public anyway.
  const key = req.get('x-write-key') ?? req.query.write_key;
  let siteId: string | null = null;
  if (typeof key === 'string' && key.length <= 64) {
    try {
      siteId = await siteIdForWriteKey(key);
    } catch (err) {
      console.error('Site lookup failed:', (err as Error).message);
      res.status(503).set('Retry-After', '5').json({ error: 'temporarily unavailable, retry later' });
      return;
    }
  }
  if (!siteId) {
    res.status(401).json({ error: 'invalid write key' });
    return;
  }
  res.locals.siteId = siteId;
  next();
}

// Runs after the query is parsed: the key must belong to the requested site.
export async function requireReadKey(req: Request, res: Response, next: NextFunction): Promise<void> {
  const key = req.get('x-read-key');
  const siteId = key ? await siteIdForReadKey(key) : null;
  if (!siteId) {
    res.status(401).json({ error: 'invalid read key' });
    return;
  }
  if (siteId !== res.locals.query.site_id) {
    res.status(403).json({ error: 'this key belongs to another site' });
    return;
  }
  next();
}
