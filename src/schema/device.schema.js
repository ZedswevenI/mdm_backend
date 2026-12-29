export const deleteDeviceSchema = {
  type: 'object',
  required: ['deviceId'],
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string', minLength: 1 },
    force: { type: 'boolean' }
  }
};
