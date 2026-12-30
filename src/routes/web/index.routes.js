import { Router } from 'express';
import authRoutes from './auth.routes.js';
import deviceRoutes from './devices.routes.js';
import commandRoutes from './commands.routes.js';
import userRoutes from './users.routes.js';
import studentRoutes from './students.routes.js';
import batchRoutes from './batches.routes.js';
import policyRoutes from './policy.routes.js';
import wallpaperRoutes from './wallpaper.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import analyticsRoutes from './analytics.routes.js';
import appRoutes from './app.routes.js';

import staffLog from '../../middlewares/staffLog.js';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import validate from '../../middlewares/validation.js';
import { staffLogSchema } from '../../schema/common.schema.js';
import staffLogController from '../../controllers/staffLog.controller.js';
import { staffRoutes } from '../../device/routes.js';

const router = Router();
router.use(staffLog);
router.use('/v2', staffRoutes);

router.use('/auth', authRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/devices', deviceRoutes);
router.use('/commands', commandRoutes);
router.use('/users', userRoutes);
router.use('/students', studentRoutes);
router.use('/batches', batchRoutes);
router.use('/policy', policyRoutes);
router.use('/wallpaper', wallpaperRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/apps', appRoutes);
router.post('/staff-log/list', validatetoken, authorise('super_admin', 'admin'), validate(staffLogSchema), staffLogController.list);

router.use('/', (req, res) => res.json({ message: 'Z7i MDM — Web API v2' }));

export default router;
