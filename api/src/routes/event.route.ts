import express from 'express';
import { addEvent, batchEvents } from '../controllers/event.controller';
import { requireWriteKey } from '../middleware/auth';
import { parseBeaconBody } from '../middleware/beacon';

const router = express.Router();
router.use(requireWriteKey, parseBeaconBody);
router.post('/', addEvent);
router.post('/batch', batchEvents);
export default router;
