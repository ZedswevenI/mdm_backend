export const deviceAnalyticsSchema = {
  type: 'object',
  required: ['deviceId'],
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string', minLength: 1 },
    from: { type: 'string' },
    to: { type: 'string' }
  }
};

export const systemAnalyticsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    from: { type: 'string' },
    to: { type: 'string' }
  }
};

export const batchAnalyticsSchema = {
  type: 'object',
  required: ['batchId'],
  additionalProperties: false,
  properties: {
    batchId: { type: 'string', minLength: 1 },
    from: { type: 'string' },
    to: { type: 'string' }
  }
};
