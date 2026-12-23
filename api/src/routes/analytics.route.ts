import express from 'express';
import {
  getEvents,
  getPageviews,
  getSessionDuration,
  getSessions,
  getSummary,
  getUniqueUsers,
} from '../controllers/analytics.controller';
import { requireReadKey } from '../middleware/auth';
import { parseAnalyticsQuery } from '../middleware/analytics.query';

const router = express.Router();
router.use(parseAnalyticsQuery, requireReadKey);
router.get('/pageviews', getPageviews);
router.get('/events', getEvents);
router.get('/sessions', getSessions);
router.get('/unique-users', getUniqueUsers);
router.get('/session-duration', getSessionDuration);
router.get('/summary', getSummary);

export default router;
