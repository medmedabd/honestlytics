import type { NextFunction, Request, Response } from 'express';

// Last middleware. Client mistakes (bad JSON, body too large) keep their status;
// anything else is logged and answered without internals.
export function errorHandler(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  const { status, type } = (err ?? {}) as { status?: number; type?: string };
  if (status && status >= 400 && status < 500) {
    res.status(status).json({ error: type ?? 'bad request' });
    return;
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'internal error' });
}
