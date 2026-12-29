import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import deviceController from '../../controllers/device.controller.js';
import authorise from '../../middlewares/authorise.js';
import { deleteDeviceSchema } from '../../schema/device.schema.js';
import { activityLogSchema, activitySummarySchema, commandHistorySchema, deviceIdSchema } from '../../schema/common.schema.js';

const routes = Router();

routes.post('/list', validatetoken, deviceController.listDevices);
routes.post('/view', validatetoken, validate(deviceIdSchema), deviceController.viewDevice);
routes.post('/command-history', validatetoken, validate(commandHistorySchema), deviceController.commandHistory);
routes.post('/device-policy', validatetoken, validate(deviceIdSchema), deviceController.viewDevicePolicy);
routes.post('/activity-log', validatetoken, validate(activityLogSchema), deviceController.activityLog);
routes.post('/activity-summary', validatetoken, validate(activitySummarySchema), deviceController.activitySummary);
routes.post('/delete', validatetoken, authorise('super_admin', 'admin'), validate(deleteDeviceSchema), deviceController.deleteDevice);

routes.use('/', (req, res) => res.json({ message: 'Inside Device routes' }));

export default routes;
