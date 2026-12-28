import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import commandController from '../../controllers/command.controller.js';
import { sendCommandSchema, broadcastCommandSchema, pendingStatusSchema } from '../../schema/command.schema.js';

const routes = Router();

// ── Commands (all POST) ───────────────────────────────────────────────────────
routes.post('/send', validatetoken, validate(sendCommandSchema), commandController.sendCommand);
routes.post('/broadcast', validatetoken, validate(broadcastCommandSchema), commandController.broadcastCommand);
routes.post('/broadcast/old', validatetoken, validate(broadcastCommandSchema), commandController.broadcastCommandold);
routes.post('/pending-status', validatetoken, validate(pendingStatusSchema), commandController.getPendingStatus);

routes.use('/', (req, res) => res.json({ message: 'Inside Command routes' }));

export default routes;
