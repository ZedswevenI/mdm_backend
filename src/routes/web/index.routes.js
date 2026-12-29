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

import { staffRoutes } from '../../device/routes.js';

const router = Router();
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

router.use('/', (req, res) => res.json({ message: 'Suguna MDM — Web API v2' }));

export default router;
