import { Router } from 'express';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import enrollController from '../../controllers/enroll.controller.js';

const routes = Router();

// The QR code can contain the enrolment Wi-Fi password, so only administrators may see it
routes.get('/qr', validatetoken, authorise('super_admin', 'admin'), enrollController.getQrCode);
routes.get('/qr-data', validatetoken, authorise('super_admin', 'admin'), enrollController.getQrData);
// Android downloads this during setup, before it can log in
routes.get('/apk', enrollController.downloadApk);

routes.use('/', (req, res) => res.json({ message: 'Inside Enroll routes' }));

export default routes;
