import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import batchController from '../../controllers/batch.controller.js';
import { activeFilterSchema, batchIdSchema } from '../../schema/common.schema.js';

const routes = Router();

routes.post('/list', validatetoken, validate(activeFilterSchema), batchController.listBatches);
routes.post('/view', validatetoken, validate(batchIdSchema), batchController.viewBatch);

routes.use('/', (req, res) => res.json({ message: 'Inside Batch routes' }));

export default routes;
