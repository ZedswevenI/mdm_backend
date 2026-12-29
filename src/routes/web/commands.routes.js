import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import commandController from '../../controllers/command.controller.js';
import { sendCommandSchema, broadcastCommandSchema, pendingStatusSchema } from '../../schema/command.schema.js';

const routes = Router();

// ── Commands (all POST) ───────────────────────────────────────────────────────
routes.post('/send', validatetoken, validate(sendCommandSchema), commandController.sendCommand);
routes.post('/broadcast', validatetoken, authorise('super_admin', 'admin'), validate(broadcastCommandSchema), commandController.broadcastCommand);
routes.post('/pending-status', validatetoken, validate(pendingStatusSchema), commandController.getPendingStatus);

routes.use('/', (req, res) => res.json({ message: 'Inside Command routes' }));

export default routes;
