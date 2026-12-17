import { Router } from 'express';
import { LiveController } from '../controllers/live.controller';

const router = Router();
const controller = new LiveController();

router.get('/locations', controller.locations);
router.get('/building-presets', controller.buildingPresets);
router.get('/status', controller.status);
router.post('/plan', controller.plan);
router.get('/yesterday', controller.yesterday);
router.post('/sync', controller.sync);

export default router;
