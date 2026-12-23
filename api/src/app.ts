import express from 'express';
import cors from 'cors';
import { isQueueUp } from './config/channel';
import { errorHandler } from './middleware/errors';
import eventRoutes from './routes/event.route';
import analyticsRoutes from './routes/analytics.route';

// Sites that may read analytics from a browser. Events are accepted from any
// origin: the SDK runs on the customers' pages and the write key identifies them.
const analyticsOrigins = (process.env.ANALYTICS_ORIGINS ?? 'http://localhost:8081').split(',');

export function createApp(): express.Express {
  const app = express();
  app.get('/health', (_req, res) => {
    const up = isQueueUp();
    res.status(up ? 200 : 503).json({ rabbitmq: up ? 'up' : 'down' });
  });
  app.use('/event', cors(), express.json({ limit: '1mb' }), express.text({ limit: '1mb' }), eventRoutes);
  app.use('/analytics', cors({ origin: analyticsOrigins }), analyticsRoutes);
  app.use(errorHandler);
  return app;
}
