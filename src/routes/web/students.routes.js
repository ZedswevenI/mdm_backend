import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import studentController from '../../controllers/student.controller.js';
import { assignDeviceSchema, viewStudentSchema, listStudentSchema, syncStudentSchema, toggleTabAccessSchema, unassignDeviceSchema, remapBatchSchema } from '../../schema/student.schema.js';

const routes = Router();

routes.post('/sync', validatetoken, authorise('super_admin', 'admin'), validate(syncStudentSchema), studentController.syncStudents);
routes.post('/list', validatetoken, validate(listStudentSchema), studentController.listStudents);
routes.post('/view', validatetoken, validate(viewStudentSchema), studentController.viewStudent);
routes.post('/assign-device', validatetoken, authorise('super_admin', 'admin'), validate(assignDeviceSchema), studentController.assignDevice);
routes.post('/toggle-access', validatetoken, authorise('super_admin', 'admin'), validate(toggleTabAccessSchema), studentController.toggleTabAccess);
routes.post('/unassign-device', validatetoken, authorise('super_admin', 'admin'), validate(unassignDeviceSchema), studentController.unassignDevice);
routes.post('/remap-batch', validatetoken, authorise('super_admin', 'admin'), validate(remapBatchSchema), studentController.remapBatch);

routes.use('/', (req, res) => res.json({ message: 'Inside Student routes' }));

export default routes;
