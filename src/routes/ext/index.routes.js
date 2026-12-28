import { Router } from 'express';
import extDeviceRoutes from './extdevice.routes.js';

const router = Router();

router.use('/device', extDeviceRoutes);

router.use('/', (req, res) => res.json({ message: 'Suguna MDM — External API' }));

export default router;
