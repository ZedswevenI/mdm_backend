export const verifyStudentSchema = {
  type: 'object',
  required: ['enrollmentNumber', 'deviceId'],
  additionalProperties: false,
  properties: {
    enrollmentNumber: { type: 'string', minLength: 1 },
    deviceId: { type: 'string', minLength: 1 }
  }
};

export const registerDeviceSchema = {
  type: 'object',
  required: ['enrollmentNumber', 'deviceId'],
  additionalProperties: false,
  properties: {
    enrollmentNumber: { type: 'string', minLength: 1 },
    deviceId: { type: 'string', minLength: 1 }
  }
};

export const fetchPolicySchema = {
  type: 'object',
  required: ['enrollmentNumber', 'deviceId'],
  additionalProperties: false,
  properties: {
    enrollmentNumber: { type: 'string', minLength: 1 },
    deviceId: { type: 'string', minLength: 1 }
  }
};
