import type { NextFunction, Request, Response } from 'express';

// navigator.sendBeacon() posts JSON as text/plain, which needs no CORS preflight.
export function parseBeaconBody(req: Request, res: Response, next: NextFunction): void {
  if (typeof req.body === 'string') {
    try {
      req.body = JSON.parse(req.body);
    } catch {
      res.status(400).json({ error: 'body is not valid JSON' });
      return;
    }
  }
  next();
}
