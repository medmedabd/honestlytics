import express from 'express';
import { addEvent, batchEvents } from '../controllers/event.controller';
import { parseBeaconBody } from '../middleware/beacon';

const router = express.Router();
router.use(parseBeaconBody);
router.post('/', addEvent);
router.post('/batch', batchEvents);
export default router;
