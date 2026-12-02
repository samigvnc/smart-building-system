import { Router } from 'express';
import energyRoutes from './energy.routes';
import liveRoutes from './live.routes';
import simulationRoutes from './simulation.routes';

const rootRouter = Router();

rootRouter.use('/simulation', simulationRoutes);
rootRouter.use('/energy', energyRoutes);
rootRouter.use('/live', liveRoutes);

rootRouter.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', uptime: process.uptime(), timestamp: new Date() });
});

export default rootRouter;
