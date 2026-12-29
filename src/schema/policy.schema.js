import constants from '../helpers/constants.js';
import { settingSchemas } from '../device/schemas.js';

const commandEntrySchema = {
  type: 'object',
  required: ['type'],
  additionalProperties: false,
  properties: {
    type: { type: 'string', enum: constants.POLICY_COMMANDS },
    payload: { type: 'object' }
  },
  allOf: Object.entries(settingSchemas).map(([type, payload]) => ({ if: { properties: { type: { const: type } } }, then: { required: ['payload'], properties: { payload } } }))
};

export const createPolicySchema = {
  type: 'object',
  required: ['name', 'commands'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 2 },
    description: { type: 'string' },
    commands: {
      type: 'array',
      items: commandEntrySchema,
      minItems: 1
    },
    batches: {
      type: 'array',
      items: { type: 'string', minLength: 1 },
      default: []
    }
  }
};

export const updatePolicySchema = {
  type: 'object',
  required: ['policyId'],
  additionalProperties: false,
  minProperties: 2,
  properties: {
    policyId: { type: 'string', minLength: 1 },
    name: { type: 'string', minLength: 2 },
    description: { type: 'string' },
    commands: {
      type: 'array',
      items: commandEntrySchema,
      minItems: 1
    },
    isActive: { type: 'boolean' },
    batches: {
      type: 'array',
      items: { type: 'string', minLength: 1 },
      default: []
    }
  }
};

export const assignBatchSchema = {
  type: 'object',
  required: ['policyId', 'batches'],
  additionalProperties: false,
  properties: {
    policyId: { type: 'string', minLength: 1 },
    batches: {
      type: 'array',
      items: { type: 'string', minLength: 1 },
      minItems: 1
    }
  }
};

export const applyPolicySchema = {
  type: 'object',
  required: ['policyId'],
  additionalProperties: false,
  properties: {
    policyId: { type: 'string', minLength: 1 }
  }
};

export const viewPolicySchema = {
  type: 'object',
  required: ['policyId'],
  additionalProperties: false,
  properties: {
    policyId: { type: 'string', minLength: 1 }
  }
};

export const duplicatePolicySchema = {
  type: 'object',
  required: ['policyId'],
  additionalProperties: false,
  properties: {
    policyId: { type: 'string', minLength: 1 }
  }
};
