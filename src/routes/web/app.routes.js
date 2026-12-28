import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import appsController from '../../controllers/app.controller.js';
import { createAppSchema, updateAppSchema, deleteAppSchema, listAppsSchema } from '../../schema/app.schema.js';

const routes = Router();

routes.post('/create', validatetoken, authorise('super_admin', 'admin'), validate(createAppSchema), appsController.createApp);
routes.post('/list', validatetoken, validate(listAppsSchema), appsController.listApps);
routes.post('/update', validatetoken, authorise('super_admin', 'admin'), validate(updateAppSchema), appsController.updateApp);
routes.post('/delete', validatetoken, authorise('super_admin', 'admin'), validate(deleteAppSchema), appsController.deleteApp);

routes.use('/', (req, res) => res.json({ message: 'Inside Apps routes' }));

export default routes;
