import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import mobStudentController from '../../controllers/studentmob.controller.js';
import { verifyStudentSchema, registerDeviceSchema, fetchPolicySchema } from '../../schema/studentmob.schema.js';

const routes = Router();

routes.post('/verify', validate(verifyStudentSchema), mobStudentController.verifyStudent);
routes.post('/register-device', validate(registerDeviceSchema), mobStudentController.registerDevice);
routes.post('/fetch-policy', validate(fetchPolicySchema), mobStudentController.fetchPolicy);

routes.use('/', (req, res) => res.json({ message: 'Inside Mobile Student routes' }));

export default routes;
