import { Router } from 'express';
import enrollController from '../../controllers/enroll.controller.js';

const routes = Router();

// ── Enroll (no auth — device calls these during provisioning) ─────────────────
routes.get('/qr', enrollController.getQrCode);
routes.get('/qr-data', enrollController.getQrData);
routes.get('/apk', enrollController.downloadApk);

routes.use('/', (req, res) => res.json({ message: 'Inside Enroll routes' }));

export default routes;
