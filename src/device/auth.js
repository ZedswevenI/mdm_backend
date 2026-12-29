import { createHmac } from 'crypto';
import jwt from 'jsonwebtoken';
import Device from '../models/Device.js';

export const TOKEN_SECONDS = 600;
// Separate from staff tokens, so one can never be used as the other
const secret = () => createHmac('sha256', process.env.JWT_SECRET).update('device-token').digest();

export const legacyAllowed = () => process.env.ALLOW_LEGACY_TABLETS === 'true';
export const issueDeviceToken = (deviceId) => jwt.sign({}, secret(), { subject: deviceId, audience: 'device', expiresIn: TOKEN_SECONDS });

const deviceFromHeader = async (header) => {
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const { sub } = jwt.verify(header.slice(7), secret(), { audience: 'device', algorithms: ['HS256'] });
    return await Device.findOne({ deviceId: sub, keyThumbprint: { $ne: null }, isdeleted: false });
  } catch {
    return null;
  }
};

export const deviceAuth = async (req, res, next) => {
  try {
    req.device = await deviceFromHeader(req.headers.authorization);
    if (!req.device) return res.status(401).json({ success: false, code: 'DEVICE_AUTH_REQUIRED', message: 'Unknown device' });
    next();
  } catch (err) {
    next(err);
  }
};

/** The one place that reads the tablet's id from the address, so the check and the connection can never mean different tablets. */
export const socketId = (url) => {
  const { pathname } = new URL(url, 'http://localhost');
  const id = pathname.startsWith('/ws/') ? pathname.slice(4) : '';
  return /^[A-Za-z0-9._:-]{1,100}$/.test(id) ? id : null;
};

/** Decides before the connection is accepted. Sets req.trusted for tablets that proved who they are. */
export const authorizeSocket = async (req) => {
  const id = socketId(req.url);
  if (!id) return false;
  if (id === 'admin-monitor') return true; // checks its own token
  if (req.headers.authorization) {
    const device = await deviceFromHeader(req.headers.authorization);
    req.trusted = device?.deviceId === id;
    return req.trusted;
  }
  // Old app versions cannot prove who they are, and may never speak for a tablet that can
  return legacyAllowed() && !(await Device.exists({ deviceId: id, keyThumbprint: { $ne: null } }));
};

/** Closes the old, unauthenticated tablet API unless it is still needed for old app versions. */
export const legacyOnly = async (req, res, next) => {
  try {
    const { deviceId } = req.body ?? {};
    // A tablet with a key of its own never uses this API, so whoever names it here is someone else
    const isProtected = typeof deviceId === 'string' && (await Device.exists({ deviceId, keyThumbprint: { $ne: null } }));
    if (legacyAllowed() && !isProtected) return next();
    res.status(410).json({ success: false, message: 'This app version is no longer supported. Update the MDM app.' });
  } catch (err) {
    next(err);
  }
};
