const id = { type: 'string', minLength: 1, maxLength: 200 };
const date = { type: 'string', maxLength: 40 };
const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });

export const noFieldsSchema = { type: 'object' };
export const deviceIdSchema = object({ deviceId: id }, ['deviceId']);
export const commandHistorySchema = object({ deviceId: id, limit: { type: 'integer', minimum: 1, maximum: 1000 } }, ['deviceId']);
export const activityLogSchema = object(
  {
    deviceId: id,
    activityType: id,
    source: id,
    from: date,
    to: date,
    page: { type: 'integer', minimum: 1 },
    limit: { type: 'integer', minimum: 1, maximum: 10000 }
  }
);
export const activitySummarySchema = object({ deviceId: id, from: date, to: date }, ['deviceId']);
export const activeFilterSchema = object({ isActive: { type: 'boolean' } });
export const batchIdSchema = object({ batchId: id }, ['batchId']);
export const listUsersSchema = object({ role: { type: 'string', enum: ['super_admin', 'admin', 'operator'] }, isActive: { type: 'boolean' } });
export const staffLogSchema = object({ userId: id, action: id, result: { type: 'string', enum: ['done', 'refused', 'failed'] }, from: { type: 'string', format: 'date-time' }, to: { type: 'string', format: 'date-time' }, page: { type: 'integer', minimum: 1, maximum: 100000 }, limit: { type: 'integer', minimum: 1, maximum: 200 } });
export const unmappedBatchesSchema = object({ policyId: id });
export const deleteWallpaperSchema = object({ filename: id }, ['filename']);
