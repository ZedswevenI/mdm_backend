// ── Command schema ────────────────────────────────────────────────────────────
export const sendCommandSchema = {
  type: 'object',
  required: ['deviceId', 'type'],
  additionalProperties: false,
  properties: {
    deviceId: {
      type: 'string',
      minLength: 1
    },
    type: {
      type: 'string',
      minLength: 1
    },
    payload: {
      type: 'object'
    }
  }
};

// ── Connect WiFi payload schema ───────────────────────────────────────────────
export const connectWifiSchema = {
  type: 'object',
  required: ['ssid'],
  additionalProperties: false,
  properties: {
    ssid: { type: 'string', minLength: 1 },
    password: { type: 'string' }
  }
};

// ── Set volume / brightness payload schema ────────────────────────────────────
export const setLevelSchema = {
  type: 'object',
  required: ['level'],
  additionalProperties: false,
  properties: {
    level: { type: 'number', minimum: 0, maximum: 100 }
  }
};

// ── App package payload schema ────────────────────────────────────────────────
export const appPackageSchema = {
  type: 'object',
  required: ['packageName'],
  additionalProperties: false,
  properties: {
    packageName: { type: 'string', minLength: 1 }
  }
};

// ── Package list payload schema ───────────────────────────────────────────────
export const packageListSchema = {
  type: 'object',
  required: ['packages'],
  additionalProperties: false,
  properties: {
    packages: {
      type: 'array',
      items: { type: 'string', minLength: 1 },
      minItems: 1
    }
  }
};

// ── Broadcast command schema ──────────────────────────────────────────────────
// export const broadcastCommandSchema = {
//   type: 'object',
//   required: ['type'],
//   additionalProperties: false,
//   properties: {
//     type: { type: 'string', minLength: 1 },
//     payload: { type: 'object' }
//   }
// };
export const broadcastCommandSchema = {
  type: 'object',
  required: ['type'],
  additionalProperties: false,
  properties: {
    type: { type: 'string', minLength: 1 },
    payload: { type: 'object' },
    expiryDays: { type: 'number', minimum: 1, maximum: 30, default: 7 }
  }
};

// ── Pending status schema ─────────────────────────────────────────────────────
export const pendingStatusSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string', minLength: 1 }
  }
};
