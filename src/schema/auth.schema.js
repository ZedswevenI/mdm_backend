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
    },
    code: { type: 'string', minLength: 1, maxLength: 20 }
  }
};

// ── Second login step ─────────────────────────────────────────────────────────
const fields = (properties) => ({ type: 'object', required: Object.keys(properties), additionalProperties: false, properties });
const password = { type: 'string', minLength: 1, maxLength: 200 };
const code = { type: 'string', minLength: 1, maxLength: 20 };
export const mfaSetupSchema = fields({ password });
export const mfaEnableSchema = fields({ code });
export const mfaDisableSchema = fields({ password, code });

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
