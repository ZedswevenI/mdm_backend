import { Router } from 'express';
import enrollRoutes from './enroll.routes.js';
import mobStudentRoutes from './student.routes.js';
import mobDeviceRoutes from './devicemob.routes.js';

const router = Router();

router.use('/enroll', enrollRoutes);
router.use('/student', mobStudentRoutes);
router.use('/device', mobDeviceRoutes);

router.use('/', (req, res) => res.json({ message: 'Suguna MDM — Mobile API v2' }));

export default router;
