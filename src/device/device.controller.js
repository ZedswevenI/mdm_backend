import Device from '../models/Device.js';
import DeviceNonce from '../models/DeviceNonce.js';
import DevicePolicy from '../models/DevicePolicy.js';
import EnrollmentToken from '../models/EnrollmentToken.js';
import CommandLog from '../models/CommandLog.js';
import DeviceActivityLog from '../models/DeviceAcitivity.model.js';
import Student from '../models/Student.js';
import logActivity from '../helpers/activityLogger.js';
import logger from '../helpers/logger.js';
import wsHandler from '../helpers/wsHandler.js';
import { randomUUID } from 'crypto';
import { issueDeviceToken, TOKEN_SECONDS } from './auth.js';
import { parseDeviceKey, random, sha256, verifyDeviceSignature } from './crypto.js';
import { signedPolicy } from './compiler.js';

const NONCE_MS = 60000;
const fail = (res, status, code, message) => res.status(status).json({ success: false, code, message });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const normalise = (token) => token.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const enroll = wrap(async (req, res) => {
  const { token, publicKey, signature, hardware, agentVersion } = req.body;
  if (!parseDeviceKey(publicKey) || !verifyDeviceSignature(publicKey, `enroll:${token}`, signature)) return fail(res, 422, 'KEY_INVALID', 'Invalid device key');
  const thumbprint = sha256(Buffer.from(publicKey, 'base64'));
  const tokenHash = sha256(normalise(token));
  const now = new Date();
  // A tablet that lost the first answer may ask again with the same key and token
  let device = await Device.findOne({ keyThumbprint: thumbprint, isdeleted: false }).select('+recoverySecret +enrolledWith');
  if (device && device.enrolledWith !== tokenHash) return fail(res, 410, 'TOKEN_INVALID', 'This enrolment code is not valid');
  if (!device) {
    const used = await EnrollmentToken.findOneAndUpdate(
      { tokenHash, revokedAt: null, expiresAt: { $gt: now }, $expr: { $lt: ['$uses', '$maxUses'] } },
      { $inc: { uses: 1 } },
      { returnDocument: 'after' }
    );
    if (!used) return fail(res, 410, 'TOKEN_INVALID', 'This enrolment code is not valid');
    const deviceId = used.deviceId ?? randomUUID();
    const identity = { publicKey, keyThumbprint: thumbprint, enrolledWith: tokenHash, recoverySecret: random(32), registeredAt: now, commandSeq: 0, policyVersion: 0, policyHash: null, releasedAt: null, isdeleted: false };
    device = await Device.findOneAndUpdate({ deviceId }, { ...identity, ...hardware, mdmVersion: agentVersion, lastSeen: now }, { upsert: true, returnDocument: 'after' }).select('+recoverySecret');
    wsHandler.disconnectDevice(deviceId, 'Enrolled again');
    await logActivity(deviceId, 'DEVICE_REGISTERED', { model: hardware.model, enrolledBy: used.createdBy }, null, 'mobile');
    logger.info(`[Device] Enrolled ${deviceId} (${hardware.model})`);
  }
  const { envelope } = await signedPolicy(device);
  res.status(201).json({ success: true, data: { deviceId: device.deviceId, recoverySecret: device.recoverySecret, policy: envelope, serverTime: Date.now() } });
});

export const nonce = wrap(async (req, res) => {
  const value = random(24);
  // Answered the same way for unknown tablets, so ids cannot be tested
  if (await Device.exists({ deviceId: req.body.deviceId, keyThumbprint: { $ne: null }, isdeleted: false }))
    await DeviceNonce.create({ nonce: value, deviceId: req.body.deviceId, expiresAt: new Date(Date.now() + NONCE_MS) });
  res.json({ success: true, data: { nonce: value } });
});

export const token = wrap(async (req, res) => {
  const { deviceId, nonce: value, signature } = req.body;
  const used = await DeviceNonce.findOneAndDelete({ nonce: value, deviceId, expiresAt: { $gt: new Date() } });
  const device = used && (await Device.findOne({ deviceId, keyThumbprint: { $ne: null }, isdeleted: false }));
  if (!device || !verifyDeviceSignature(device.publicKey, `login:${deviceId}:${value}`, signature)) return fail(res, 401, 'DEVICE_AUTH_REQUIRED', 'Unknown device');
  res.json({ success: true, data: { token: issueDeviceToken(deviceId), expiresIn: TOKEN_SECONDS, serverTime: Date.now() } });
});

export const policy = wrap(async (req, res) => {
  const { version, envelope } = await signedPolicy(req.device);
  await Device.updateOne({ deviceId: req.device.deviceId }, { lastSeen: new Date() });
  res.json({ success: true, data: { version, envelope, serverTime: Date.now() } });
});

export const report = wrap(async (req, res) => {
  const { deviceId, policyVersion } = req.device;
  const { version, status, mode, controls, exam = null, batteryLevel, mdmVersion, androidVersion } = req.body;
  const facts = { batteryLevel, mdmVersion, androidVersion };
  Object.keys(facts).forEach((k) => facts[k] === undefined && delete facts[k]);
  await Device.updateOne({ deviceId }, { ...facts, lastSeen: new Date(), compliance: { version, status, mode, controls, exam, reportedAt: new Date() } });
  // A report about an older policy says nothing about the current one
  if (version === policyVersion) {
    const failed = controls.filter((c) => c.status === 'FAILED');
    await DevicePolicy.updateOne({ deviceId, isdeleted: false }, { applyStatus: status, results: failed.map((c) => ({ commandId: c.key, type: c.key, status: 'FAILURE', message: c.reason ?? '' })) }, { sort: { lastAppliedAt: -1 } });
  }
  res.json({ success: true, data: { current: version === policyVersion } });
});

/** Everything still waiting, in order. Sent again until the tablet has answered. */
export const commands = wrap(async (req, res) => {
  const open = await CommandLog.find({ deviceId: req.device.deviceId, seq: { $ne: null }, status: { $in: ['SENT', 'DEVICE_OFFLINE'] }, expiresAt: { $gt: new Date() } }).sort({ seq: 1 }).limit(50);
  await CommandLog.updateMany({ _id: { $in: open.map((c) => c._id) } }, { status: 'SENT' });
  res.json({ success: true, data: { envelopes: open.map(wsHandler.commandEnvelope) } });
});

export const events = wrap(async (req, res) => {
  const { deviceId } = req.device;
  const student = await Student.findOne({ deviceId, isdeleted: false }).select('studentId').lean();
  const now = Date.now();
  await DeviceActivityLog.insertMany(
    req.body.events.map((e) => ({ deviceId, studentId: student?.studentId ?? null, activityType: e.type, meta: e.data ?? {}, source: 'mobile', createdAt: new Date(Math.min(e.at, now)) })),
    { ordered: false }
  );
  res.json({ success: true });
});
