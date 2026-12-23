import express from 'express';
import cors from 'cors';
import eventRoutes from './routes/event.route';
import analyticsRoutes from './routes/analytics.route';

export function createApp(): express.Express {
  const app = express();
  app.use(cors({ origin: 'http://localhost:8081' }));
  app.use(express.json());
  app.use('/event', eventRoutes);
  app.use('/analytics', analyticsRoutes);
  return app;
}
