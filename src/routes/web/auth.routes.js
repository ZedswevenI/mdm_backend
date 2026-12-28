import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import authController from '../../controllers/auth.controller.js';
import { loginSchema, refreshTokenSchema, createAdminSchema, changePasswordSchema } from '../../schema/auth.schema.js';

const routes = Router();

// ── Public ────────────────────────────────────────────────────────────────────
routes.post('/login', validate(loginSchema), authController.login);
routes.post('/refresh', validate(refreshTokenSchema), authController.refreshToken);

// ── Protected ─────────────────────────────────────────────────────────────────
routes.post('/logout', validatetoken, authController.logout);
routes.post('/profile', validatetoken, authController.getProfile);
routes.post('/change-password', validatetoken, validate(changePasswordSchema), authController.changePassword);
routes.post('/create-admin', validatetoken, validate(createAdminSchema), authController.createAdmin);
routes.post('/list-admins', validatetoken, authController.listAdmins);

routes.use('/', (req, res) => res.json({ message: 'Inside Auth routes' }));

export default routes;
