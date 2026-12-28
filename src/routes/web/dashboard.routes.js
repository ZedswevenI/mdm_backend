import { Router } from 'express';
import validatetoken from '../../middlewares/auth.js';
import dashboardController from '../../controllers/dashboard.controller.js';

const routes = Router();

routes.post('/stats', validatetoken, dashboardController.getStats);

routes.use('/', (req, res) => res.json({ message: 'Inside Dashboard routes' }));

export default routes;
