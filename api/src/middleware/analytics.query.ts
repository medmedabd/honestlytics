import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

const MAX_RANGE_DAYS = 366;
const DAY_MS = 86_400_000;
const utcDay = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10);

const QuerySchema = z
  .object({
    site_id: z.uuid(),
    from: z.iso.date().default(() => utcDay(7)),
    to: z.iso.date().default(() => utcDay(0)),
    event_name: z.string().min(1).max(128).optional(),
  })
  .refine((q) => q.from <= q.to, { path: ['from'], error: 'must not be after "to"' })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= MAX_RANGE_DAYS * DAY_MS, {
    path: ['to'],
    error: `range must not exceed ${MAX_RANGE_DAYS} days`,
  });

export type AnalyticsQuery = z.infer<typeof QuerySchema>;
export type AnalyticsResponse = Response<unknown, { query: AnalyticsQuery }>;

export function parseAnalyticsQuery(req: Request, res: AnalyticsResponse, next: NextFunction): void {
  const result = QuerySchema.safeParse(req.query);
  if (!result.success) {
    res.status(400).json({ error: 'invalid query', details: z.flattenError(result.error).fieldErrors });
    return;
  }
  res.locals.query = result.data;
  next();
}
