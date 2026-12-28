import { ACTIVITY_TYPES_LIST } from '../models/DeviceAcitivity.model.js';

export const logActivitySchema = {
  type: 'object',
  required: ['deviceId', 'logs'],
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string', minLength: 1 },
    logs: {
      type: 'array',
      minItems: 1,
      maxItems: 100,
      items: {
        type: 'object',
        required: ['activityType'],
        additionalProperties: false,
        properties: {
          activityType: { type: 'string', enum: ACTIVITY_TYPES_LIST },
          meta: { type: 'object', default: {} },
          timestamp: { type: 'string' }
        }
      }
    }
  }
};

export const verifyDeviceSchema = {
  type: 'object',
  required: ['deviceId'],
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string', minLength: 1 }
  }
};
