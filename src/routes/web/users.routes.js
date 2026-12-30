import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import userController from '../../controllers/user.controller.js';
import { createUserSchema, updateUserSchema, toggleUserSchema, viewUserSchema } from '../../schema/user.schema.js';
import { listUsersSchema } from '../../schema/common.schema.js';

const routes = Router();

routes.post('/create', validatetoken, authorise('super_admin', 'admin'), validate(createUserSchema), userController.createUser);
routes.post('/list',   validatetoken, authorise('super_admin', 'admin'), validate(listUsersSchema), userController.listUsers);
routes.post('/view',   validatetoken, authorise('super_admin', 'admin'), validate(viewUserSchema),   userController.viewUser);
routes.post('/update', validatetoken, authorise('super_admin', 'admin'), validate(updateUserSchema), userController.updateUser);
routes.post('/reset-mfa', validatetoken, authorise('super_admin', 'admin'), validate(viewUserSchema), userController.resetMfa);
routes.post('/toggle', validatetoken, authorise('super_admin', 'admin'), validate(toggleUserSchema), userController.toggleUser);

routes.use('/', (req, res) => res.json({ message: 'Inside User routes' }));

export default routes;
