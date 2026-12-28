import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import analyticsController from '../../controllers/analytics.controller.js';
import { deviceAnalyticsSchema, systemAnalyticsSchema, batchAnalyticsSchema } from '../../schema/analytics.schema.js';

const routes = Router();

routes.post('/device', validatetoken, validate(deviceAnalyticsSchema), analyticsController.deviceAnalytics);
routes.post('/system', validatetoken, validate(systemAnalyticsSchema), analyticsController.systemAnalytics);
routes.post('/batch', validatetoken, validate(batchAnalyticsSchema), analyticsController.batchAnalytics);

routes.use('/', (req, res) => res.json({ message: 'Inside Analytics routes' }));

export default routes;
