export const lockDeviceSchema = {
  type: 'object',
  required: ['deviceId'],
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string', minLength: 1 },
    lockType: { type: 'string', enum: ['SOFT_LOCK', 'HARD_LOCK'], default: 'SOFT_LOCK' },
    reason: { type: 'string', default: '' }
  }
};

export const unlockDeviceSchema = {
  type: 'object',
  required: ['deviceId'],
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string', minLength: 1 },
    reason: { type: 'string', default: '' }
  }
};

export const lockStatusSchema = {
  type: 'object',
  required: ['deviceId'],
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string', minLength: 1 }
  }
};
