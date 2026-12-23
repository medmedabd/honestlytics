import express from 'express';
import { addEvent, batchEvents } from '../controllers/event.controller';

const router = express.Router();
router.post('/', addEvent);
router.post('/batch', batchEvents);
export default router;
