import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import apiKeyAuth from '../../middlewares/apiKeyAuth.js';
import extController from '../../controllers/ext.controller.js';
import { lockDeviceSchema, unlockDeviceSchema, lockStatusSchema } from '../../schema/ext.schema.js';

const routes = Router();

routes.post('/lock', apiKeyAuth, validate(lockDeviceSchema), extController.lockDevice);
routes.post('/unlock', apiKeyAuth, validate(unlockDeviceSchema), extController.unlockDevice);
routes.post('/lock-status', apiKeyAuth, validate(lockStatusSchema), extController.lockStatus);

routes.use('/', (req, res) => res.json({ message: 'Inside Ext Device routes' }));

export default routes;
