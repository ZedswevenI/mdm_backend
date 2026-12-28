export const createUserSchema = {
  type: 'object',
  required: ['full_name', 'email', 'phone', 'password', 'role'],
  additionalProperties: false,
  properties: {
    full_name: { type: 'string', minLength: 2 },
    email: { type: 'string', format: 'email' },
    phone: { type: 'string', pattern: '^\\d{10}$' },
    password: { type: 'string', minLength: 8 },
    role: { type: 'string', enum: ['super_admin', 'admin', 'operator'] }
  }
};

export const updateUserSchema = {
  type: 'object',
  required: ['userId'],
  additionalProperties: false,
  minProperties: 2,
  properties: {
    userId: { type: 'string', minLength: 1 },
    full_name: { type: 'string', minLength: 2 },
    email: { type: 'string', format: 'email' },
    phone: { type: 'string', pattern: '^\\d{10}$' },
    role: { type: 'string', enum: ['admin', 'operator'] }
  }
};

export const toggleUserSchema = {
  type: 'object',
  required: ['userId', 'isActive'],
  additionalProperties: false,
  properties: {
    userId: { type: 'string', minLength: 1 },
    isActive: { type: 'boolean' }
  }
};

export const viewUserSchema = {
  type: 'object',
  required: ['userId'],
  additionalProperties: false,
  properties: {
    userId: { type: 'string', minLength: 1 }
  }
};
