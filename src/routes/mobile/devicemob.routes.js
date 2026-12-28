import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import mobDeviceController from '../../controllers/devicemob.controller.js';
import { logActivitySchema, verifyDeviceSchema } from '../../schema/devicemob.schema.js';

const routes = Router();

routes.post('/log-activity', validate(logActivitySchema), mobDeviceController.logActivity);
routes.post('/verify', validate(verifyDeviceSchema), mobDeviceController.verifyDevice);

routes.use('/', (req, res) => res.json({ message: 'Inside Mobile Device routes' }));

export default routes;
