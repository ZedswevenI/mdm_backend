import { Router } from 'express';
import validate from '../../middlewares/validation.js';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import policyController from '../../controllers/policy.controller.js';
import { createPolicySchema, updatePolicySchema, assignBatchSchema, applyPolicySchema, viewPolicySchema, duplicatePolicySchema } from '../../schema/policy.schema.js';
import { activeFilterSchema, unmappedBatchesSchema } from '../../schema/common.schema.js';

const routes = Router();

routes.post('/create', validatetoken, authorise('super_admin', 'admin'), validate(createPolicySchema), policyController.createPolicy);
routes.post('/list', validatetoken, validate(activeFilterSchema), policyController.listPolicies);
routes.post('/view', validatetoken, validate(viewPolicySchema), policyController.viewPolicy);
routes.post('/update', validatetoken, authorise('super_admin', 'admin'), validate(updatePolicySchema), policyController.updatePolicy);
routes.post('/assign-batch', validatetoken, authorise('super_admin', 'admin'), validate(assignBatchSchema), policyController.assignBatch);
routes.post('/apply', validatetoken, authorise('super_admin', 'admin', 'operator'), validate(applyPolicySchema), policyController.applyPolicy);
routes.post('/duplicate', validatetoken, authorise('super_admin', 'admin'), validate(duplicatePolicySchema), policyController.duplicatePolicy);
routes.post('/unmapped-batches', validatetoken, validate(unmappedBatchesSchema), policyController.getUnmappedBatches);

routes.use('/', (req, res) => res.json({ message: 'Inside Policy routes' }));

export default routes;
