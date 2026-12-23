import express from 'express';
import cors from 'cors';
import { isQueueUp } from './config/channel';
import { errorHandler } from './middleware/errors';
import eventRoutes from './routes/event.route';
import analyticsRoutes from './routes/analytics.route';

export function createApp(): express.Express {
  const app = express();
  app.use(cors({ origin: 'http://localhost:8081' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.text({ limit: '1mb' }));
  app.get('/health', (_req, res) => {
    const up = isQueueUp();
    res.status(up ? 200 : 503).json({ rabbitmq: up ? 'up' : 'down' });
  });
  app.use('/event', eventRoutes);
  app.use('/analytics', analyticsRoutes);
  app.use(errorHandler);
  return app;
}
