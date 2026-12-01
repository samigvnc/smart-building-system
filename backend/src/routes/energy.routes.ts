import { Router } from 'express';
import { EnergyController } from '../controllers/energy.controller';

const router = Router();
const controller = new EnergyController();

router.post('/simulate-step', controller.simulateStep);
router.post('/run-scenario', controller.runScenario);

export default router;
