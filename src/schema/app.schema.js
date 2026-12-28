export const createAppSchema = {
  type: 'object',
  required: ['appName', 'packageName'],
  additionalProperties: false,
  properties: {
    appName: { type: 'string', minLength: 1 },
    packageName: { type: 'string', minLength: 1, pattern: '^[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+$' },
    appUrl: { type: 'string', default: '' }
  }
};

export const updateAppSchema = {
  type: 'object',
  required: ['appId'],
  additionalProperties: false,
  minProperties: 2,
  properties: {
    appId: { type: 'string', minLength: 1 },
    appName: { type: 'string', minLength: 1 },
    packageName: { type: 'string', minLength: 1, pattern: '^[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+$' },
    appUrl: { type: 'string' }
  }
};

export const deleteAppSchema = {
  type: 'object',
  required: ['appId'],
  additionalProperties: false,
  properties: {
    appId: { type: 'string', minLength: 1 }
  }
};

export const listAppsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    search: { type: 'string' }
  }
};
