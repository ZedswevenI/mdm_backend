import { createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, timingSafeEqual, verify } from 'crypto';

const b64 = (data) => Buffer.from(data).toString('base64url');
export const sha256 = (data) => createHash('sha256').update(data).digest('base64url');
export const random = (bytes) => randomBytes(bytes).toString('base64url');

/** Base64 PKCS8 private key, as stored in DEVICE_SIGNING_KEY. */
export const newSigningKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');

let cached;
const signingKey = () => {
  const text = process.env.DEVICE_SIGNING_KEY;
  if (!text) throw Object.assign(new Error('DEVICE_SIGNING_KEY is not set'), { statusCode: 503 });
  if (cached?.text !== text) {
    const key = createPrivateKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'pkcs8' });
    const spki = createPublicKey(key).export({ format: 'der', type: 'spki' });
    cached = { text, key, spki, kid: sha256(spki).slice(0, 16) };
  }
  return cached;
};

/** The public key that is built into the Android app (MDM_PUBLIC_KEY). */
export const signingPublicKey = () => signingKey().spki.toString('base64');

/** JWS compact, ES256. Tablets accept nothing that is not signed like this. */
export const signEnvelope = (typ, payload) => {
  const { key, kid } = signingKey();
  const body = `${b64(JSON.stringify({ alg: 'ES256', kid, typ }))}.${b64(JSON.stringify(payload))}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
};

/** Accepts only P-256 public keys. Returns null for anything else. */
export const parseDeviceKey = (spkiBase64) => {
  try {
    const key = createPublicKey({ key: Buffer.from(spkiBase64, 'base64'), format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1' ? key : null;
  } catch {
    return null;
  }
};

export const verifyDeviceSignature = (spkiBase64, text, signature) => {
  const key = parseDeviceKey(spkiBase64);
  try {
    return !!key && verify('sha256', Buffer.from(text), { key, dsaEncoding: 'der' }, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
};

export const CODE_WINDOW_MS = 15 * 60 * 1000;
/** How many different codes one quarter of an hour has for each purpose. The tablet tries them all. */
export const CODES_PER_WINDOW = 10;

/** Eight digits staff can type on a tablet that has no network. Valid for one purpose, for 15 to 30 minutes. nth: 0 to 9. */
export const recoveryCode = (secret, purpose, now = Date.now(), nth = 0) => {
  const mac = createHmac('sha256', Buffer.from(secret, 'base64url')).update(`${purpose}:${Math.floor(now / CODE_WINDOW_MS)}${nth ? `:${nth}` : ''}`).digest();
  const number = mac.readUInt32BE(mac[31] & 0x0f) & 0x7fffffff;
  return String(number % 1e8).padStart(8, '0');
};

export const safeEqual = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
