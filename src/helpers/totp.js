import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'crypto';

// Six-digit codes as shown by Google Authenticator and similar apps (RFC 6238: SHA-1, 30 seconds)
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_MS = 30_000;

export const toBase32 = (data) => {
  let bits = '';
  for (const byte of data) bits += byte.toString(2).padStart(8, '0');
  return bits.match(/.{1,5}/g).map((b) => LETTERS[parseInt(b.padEnd(5, '0'), 2)]).join('');
};
export const fromBase32 = (text) => {
  const bits = [...text].map((c) => LETTERS.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
};

export const newSecret = () => toBase32(randomBytes(20));

export const codeAt = (secret, step) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 0x0f) & 0x7fffffff) % 1e6).padStart(6, '0');
};

/** The time step the code belongs to, or null. One step early or late is accepted, because clocks differ. */
export const matchingStep = (secret, code, now = Date.now()) => {
  const current = Math.floor(now / STEP_MS);
  return [current, current - 1, current + 1].find((s) => codeAt(secret, s) === code) ?? null;
};

export const setupLink = (secret, email) => `otpauth://totp/${encodeURIComponent(`Z7i MDM:${email}`)}?secret=${secret}&issuer=${encodeURIComponent('Z7i MDM')}`;

// ── Storing ──────────────────────────────────────────────────────────────────
// Encrypted, so that a copy of the database alone does not give away the second step
const key = () => Buffer.from(hkdfSync('sha256', process.env.DEVICE_SIGNING_KEY || process.env.JWT_REFRESH_SECRET, '', 'z7i-mdm-second-step', 32));

export const seal = (text) => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
};
/** Null when the server's key has changed since. */
export const unseal = (sealed) => {
  try {
    const all = Buffer.from(sealed, 'base64url');
    const d = createDecipheriv('aes-256-gcm', key(), all.subarray(0, 12)).setAuthTag(all.subarray(12, 28));
    return Buffer.concat([d.update(all.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
};

/** For the day the phone is lost. 50 random bits each, so a plain hash is enough. */
export const newRecoveryCodes = () => Array.from({ length: 8 }, () => toBase32(randomBytes(7)).slice(0, 10).toLowerCase().replace(/(.{5})/, '$1-'));
export const hashRecoveryCode = (code) => createHash('sha256').update(code.toLowerCase().replace(/[^a-z0-9]/g, '')).digest('base64url');
