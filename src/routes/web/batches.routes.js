import { Router } from 'express';
import validatetoken from '../../middlewares/auth.js';
import batchController from '../../controllers/batch.controller.js';

const routes = Router();

routes.post('/list', validatetoken, batchController.listBatches);
routes.post('/view', validatetoken, batchController.viewBatch);

routes.use('/', (req, res) => res.json({ message: 'Inside Batch routes' }));

export default routes;
