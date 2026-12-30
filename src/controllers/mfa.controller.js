import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import User from '../models/User.js';
import wsHandler from '../helpers/wsHandler.js';
import logger from '../helpers/logger.js';
import { generateTokens } from '../helpers/tokens.js';
import { checkCode } from '../helpers/secondStep.js';
import { hashRecoveryCode, matchingStep, newRecoveryCodes, newSecret, seal, setupLink, unseal } from '../helpers/totp.js';

const refuse = (res, message, status = 400) => res.status(status).json({ success: false, message });
const passwordIs = async (userId, password) => bcrypt.compare(password, (await User.findOne({ userId }).select('password')).password);

/** Step one: a new secret for the phone. Nothing changes until the first code from it has been entered. */
const setup = async (req, res, next) => {
  try {
    const { userId, email, mfaEnabledAt } = req.user;
    if (mfaEnabledAt) return refuse(res, 'Login codes are already on', 409);
    if (!(await passwordIs(userId, req.body.password))) return refuse(res, 'The password is incorrect');
    const secret = newSecret();
    await User.updateOne({ userId }, { $set: { 'mfa.pending': seal(secret) } });
    return res.json({ success: true, data: { secret, qr: await QRCode.toDataURL(setupLink(secret, email), { width: 220, margin: 1 }) } });
  } catch (err) {
    next(err);
  }
};

const enable = async (req, res, next) => {
  try {
    const { userId, mfaEnabledAt } = req.user;
    const pending = (await User.findOne({ userId }).select('+mfa')).mfa?.pending;
    const secret = pending && unseal(pending);
    if (mfaEnabledAt || !secret) return refuse(res, 'Start again with a new QR code', 409);
    const step = matchingStep(secret, req.body.code.replace(/\s/g, ''));
    if (!step) return refuse(res, 'That code is not right. Check that the time on your phone is set automatically.');
    const recoveryCodes = newRecoveryCodes();
    const now = new Date();
    const saved = await User.updateOne(
      { userId, mfaEnabledAt: null, 'mfa.pending': pending },
      { $set: { mfaEnabledAt: now, mfa: { secret: seal(secret), lastStep: step, failures: 0, recovery: recoveryCodes.map(hashRecoveryCode) } } }
    );
    if (saved.modifiedCount !== 1) return refuse(res, 'Start again with a new QR code', 409);
    // Sessions that began with the password alone end; this one continues with a new token
    wsHandler.disconnectUser(userId);
    res.clearCookie('refreshToken');
    logger.info(`[Auth] Login codes on: ${userId}`);
    return res.json({ success: true, message: 'Login codes are on', data: { recoveryCodes, accessToken: generateTokens(req.user).accessToken } });
  } catch (err) {
    next(err);
  }
};

/** Also the way to a new phone: off with the old one, then on with the new one. */
const disable = async (req, res, next) => {
  try {
    const { userId, mfaEnabledAt } = req.user;
    if (!mfaEnabledAt) return refuse(res, 'Login codes are already off', 409);
    if (!(await passwordIs(userId, req.body.password))) return refuse(res, 'The password is incorrect');
    const result = await checkCode(userId, req.body.code);
    if (result !== 'ok') return refuse(res, result === 'blocked' ? 'Too many wrong codes. Try again in 15 minutes.' : 'That code is not right', result === 'blocked' ? 429 : 400);
    await User.updateOne({ userId }, { $set: { mfaEnabledAt: null }, $unset: { mfa: 1 } });
    logger.info(`[Auth] Login codes off: ${userId}`);
    return res.json({ success: true, message: 'Login codes are off' });
  } catch (err) {
    next(err);
  }
};

export default { setup, enable, disable };
