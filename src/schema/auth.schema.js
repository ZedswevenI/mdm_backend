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
  additionalProperties: false,
  properties: {
    refreshToken: { type: 'string', minLength: 1 }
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
