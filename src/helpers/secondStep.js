import User from '../models/User.js';
import { hashRecoveryCode, matchingStep, unseal } from './totp.js';

const TRIES = 10;
const BLOCK_MS = 15 * 60 * 1000;

/** Administrators must use the second step in production. MFA_REQUIRED=true or false overrides this. */
const isRequired = (role) => {
  const wanted = process.env.MFA_REQUIRED ? process.env.MFA_REQUIRED === 'true' : process.env.NODE_ENV === 'production';
  return wanted && (role === 'super_admin' || role === 'admin');
};
/** Signed in, but may do nothing except switching the second step on. */
export const setupMissing = (user) => isRequired(user.role) && !user.mfaEnabledAt;

/** Checks a code from the phone, or one of the spare codes. Each works once. Returns 'ok', 'wrong' or 'blocked'. */
export const checkCode = async (userId, code) => {
  const now = new Date();
  // Counted before it is checked, so that many requests at the same time give no extra tries
  const user = await User.findOneAndUpdate(
    { userId, $or: [{ 'mfa.blockedUntil': null }, { 'mfa.blockedUntil': { $lte: now } }] },
    { $inc: { 'mfa.failures': 1 } },
    { returnDocument: 'after' }
  ).select('+mfa');
  if (!user) return 'blocked';
  if (user.mfa.failures > TRIES) {
    await User.updateOne({ userId }, { $set: { 'mfa.blockedUntil': new Date(now.getTime() + BLOCK_MS), 'mfa.failures': 0 } });
    return 'blocked';
  }
  const text = code.replace(/\s/g, '');
  let used;
  if (/^\d{6}$/.test(text)) {
    const secret = unseal(user.mfa.secret);
    const step = secret && matchingStep(secret, text);
    if (!step) return 'wrong';
    used = await User.updateOne({ userId, $or: [{ 'mfa.lastStep': null }, { 'mfa.lastStep': { $lt: step } }] }, { $set: { 'mfa.lastStep': step, 'mfa.failures': 0 } });
  } else {
    const hash = hashRecoveryCode(text);
    used = await User.updateOne({ userId, 'mfa.recovery': hash }, { $pull: { 'mfa.recovery': hash }, $set: { 'mfa.failures': 0 } });
  }
  return used.modifiedCount === 1 ? 'ok' : 'wrong';
};
