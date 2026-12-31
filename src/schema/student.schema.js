export const assignDeviceSchema = {
  type: 'object',
  required: ['studentId', 'deviceId'],
  additionalProperties: false,
  properties: {
    studentId: { type: 'string', minLength: 1 },
    deviceId: { type: 'string', minLength: 1 }
  }
};

export const viewStudentSchema = {
  type: 'object',
  required: ['studentId'],
  additionalProperties: false,
  properties: {
    studentId: { type: 'string', minLength: 1 }
  }
};

export const listStudentSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    batchId: { type: 'string' },
    deviceId: { type: 'string' },
    isActive: { type: 'boolean' },
    search: { type: 'string' },
    limit: { type: 'number', minimum: 1, maximum: 5000 },
    page: { type: 'number', minimum: 1 }
  }
};

export const syncStudentSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    batchId: { type: 'string' },
    confirmLargeChange: { type: 'boolean' }
  }
};

export const toggleTabAccessSchema = {
  type: 'object',
  required: ['studentId', 'tabAccessEnabled'],
  additionalProperties: false,
  properties: {
    studentId: { type: 'string', minLength: 1 },
    tabAccessEnabled: { type: 'boolean' }
  }
};

export const unassignDeviceSchema = {
  type: 'object',
  required: ['studentId'],
  additionalProperties: false,
  properties: {
    studentId: { type: 'string', minLength: 1 }
  }
};

export const remapBatchSchema = {
  type: 'object',
  required: ['studentId', 'batchId'],
  additionalProperties: false,
  properties: {
    studentId: { type: 'string', minLength: 1 },
    batchId: { type: 'string', minLength: 1 }
  }
};
