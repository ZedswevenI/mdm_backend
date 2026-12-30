import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import authController from '../../controllers/auth.controller.js';
import loginLimit, { codeLimit } from '../../middlewares/loginLimit.js';
import mfaController from '../../controllers/mfa.controller.js';
import { loginSchema, refreshTokenSchema, changePasswordSchema, mfaSetupSchema, mfaEnableSchema, mfaDisableSchema } from '../../schema/auth.schema.js';

const routes = Router();

// ── Public ────────────────────────────────────────────────────────────────────
routes.post('/login', validate(loginSchema), loginLimit, authController.login);
routes.post('/refresh', validate(refreshTokenSchema), authController.refreshToken);

// ── Protected ─────────────────────────────────────────────────────────────────
routes.post('/logout', validatetoken, authController.logout);
routes.post('/profile', validatetoken, authController.getProfile);
routes.post('/change-password', validatetoken, validate(changePasswordSchema), authController.changePassword);
routes.post('/mfa/setup', validatetoken, validate(mfaSetupSchema), codeLimit, mfaController.setup);
routes.post('/mfa/enable', validatetoken, validate(mfaEnableSchema), codeLimit, mfaController.enable);
routes.post('/mfa/disable', validatetoken, validate(mfaDisableSchema), codeLimit, mfaController.disable);

routes.use('/', (req, res) => res.json({ message: 'Inside Auth routes' }));

export default routes;
