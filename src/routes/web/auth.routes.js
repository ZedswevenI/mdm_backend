import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import authController from '../../controllers/auth.controller.js';
import loginLimit from '../../middlewares/loginLimit.js';
import { loginSchema, refreshTokenSchema, changePasswordSchema } from '../../schema/auth.schema.js';

const routes = Router();

// ── Public ────────────────────────────────────────────────────────────────────
routes.post('/login', validate(loginSchema), loginLimit, authController.login);
routes.post('/refresh', validate(refreshTokenSchema), authController.refreshToken);

// ── Protected ─────────────────────────────────────────────────────────────────
routes.post('/logout', validatetoken, authController.logout);
routes.post('/profile', validatetoken, authController.getProfile);
routes.post('/change-password', validatetoken, validate(changePasswordSchema), authController.changePassword);

routes.use('/', (req, res) => res.json({ message: 'Inside Auth routes' }));

export default routes;
