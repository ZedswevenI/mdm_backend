// ── No request body schemas needed for enroll (GET-only routes) ───────────────
// Kept here for future extension e.g. custom provisioning payload

export const enrollQuerySchema = {
  type: 'object',
  additionalProperties: true,
  properties: {}
};
