// ── Login schema ──────────────────────────────────────────────────────────────
export const loginSchema = {
  type: 'object',
  required: ['email', 'password'],
  additionalProperties: false,
  properties: {
    email: {
      type: 'string',
      format: 'email'
    },
    password: {
      type: 'string',
      minLength: 1
    }
  }
};

// ── Refresh token schema ──────────────────────────────────────────────────────
export const refreshTokenSchema = {
  type: 'object',
  required: ['refreshToken'],
  additionalProperties: false,
  properties: {
    refreshToken: { type: 'string', minLength: 1 }
  }
};

// ── Create admin schema ───────────────────────────────────────────────────────
export const createAdminSchema = {
  type: 'object',
  required: ['full_name', 'email', 'password'],
  additionalProperties: false,
  properties: {
    full_name: { type: 'string', minLength: 2 },
    email: {
      type: 'string',
      format: 'email'
    },
    password: {
      type: 'string',
      minLength: 8
    },
    role: {
      type: 'string',
      enum: ['super_admin', 'admin']
    }
  }
};

// ── Update admin schema ───────────────────────────────────────────────────────
export const updateAdminSchema = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    full_name: { type: 'string', minLength: 2 },
    email: { type: 'string', format: 'email' },
    role: { type: 'string', enum: ['super_admin', 'admin'] },
    isActive: { type: 'boolean' }
  }
};

// ── Change password schema ────────────────────────────────────────────────────
export const changePasswordSchema = {
  type: 'object',
  required: ['currentPassword', 'newPassword'],
  additionalProperties: false,
  properties: {
    currentPassword: { type: 'string', minLength: 1 },
    newPassword: { type: 'string', minLength: 8 }
  }
};
