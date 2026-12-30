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
import PolicyGroup from '../models/PolicyGroup.js';
import { setDevicePolicy } from '../helpers/devicePolicy.js';

const NONCE_MS = 60000;
const fail = (res, status, code, message) => res.status(status).json({ success: false, code, message });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const normalise = (token) => token.toUpperCase().replace(/[^A-Z0-9]/g, '');

const isOnline = (deviceId) => wsHandler.getConnectedDevices().includes(deviceId);
/** Some makers leave the same number in every tablet. */
const realSerial = (value) => {
  const serial = value?.trim() ?? '';
  return serial.length >= 6 && !/^(unknown|(.)\2*|0?123456789\w*)$/i.test(serial) ? serial : null;
};

/** The same tablet from before its reset. Its old entry leaves the list; the tablet still belongs to the same student. The history stays. */
const retirePrevious = async (device) => {
  const serialNumber = realSerial(device.serialNumber);
  if (!serialNumber) return;
  const { deviceId, manufacturer, model } = device;
  for (const old of await Device.find({ serialNumber, manufacturer, model, deviceId: { $ne: deviceId }, isdeleted: false }).sort({ lastSeen: 1 })) {
    if (isOnline(old.deviceId)) continue;
    const student = await Student.findOneAndUpdate({ deviceId: old.deviceId, isdeleted: false }, { deviceId: null, deviceAssignedAt: null, updatedBy: 'set-up-again' });
    await DevicePolicy.updateMany({ deviceId: old.deviceId, isdeleted: false }, { isdeleted: true });
    await Device.updateOne({ deviceId: old.deviceId }, { isdeleted: true, connected: false });
    const owner = student?.studentId ?? old.belongsTo;
    // Not if somebody has the tablet already
    if (owner && !(await Student.exists({ deviceId, isdeleted: false }))) await Device.updateOne({ deviceId }, { belongsTo: owner });
    if (student) await logActivity(old.deviceId, 'STUDENT_UNMAPPED', { studentId: student.studentId, reason: 'set-up-again' }, student.studentId, 'system');
    await logActivity(old.deviceId, 'DEVICE_DELETED', { deletedBy: 'set-up-again', replacedBy: deviceId }, student?.studentId ?? null, 'system');
    wsHandler.broadcastToAdmins({ event: 'DEVICE_DELETED', deviceId: old.deviceId });
    logger.info(`[Device] ${old.deviceId} was set up again as ${deviceId}`);
  }
};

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
    await retirePrevious(device);
  }
  const { envelope } = await signedPolicy(device);
  res.status(201).json({ success: true, data: { deviceId: device.deviceId, recoverySecret: device.recoverySecret, policy: envelope, serverTime: Date.now() } });
});

/** The tablet a student had before may be replaced, unless it is one that is in use. */
const inUse = async (student, device) => {
  if (!student.deviceId || student.deviceId === device.deviceId) return false;
  const other = await Device.findOne({ deviceId: student.deviceId, isdeleted: false });
  if (!other || other.releasedAt) return false;
  // The same tablet, set up once more
  const [mine, theirs] = [realSerial(device.serialNumber), realSerial(other.serialNumber)];
  if (mine && mine === theirs) return false;
  // Certainly another tablet. Only the office may move a student, otherwise anybody could take over a classmate whose tablet is off
  if (other.keyThumbprint || (mine && theirs)) return true;
  return isOnline(other.deviceId);
};

/** A tablet without a student: somebody types an enrolment number on it, sees the name and confirms. */
export const claimStudent = wrap(async (req, res) => {
  const { device } = req;
  const { deviceId } = device;
  const typed = req.body.enrollmentNumber.trim();
  if (await Student.exists({ deviceId, isdeleted: false })) return fail(res, 409, 'ALREADY_ASSIGNED', 'This tablet has a student already');
  const student = await Student.findOne({ enrollmentNumber: { $in: [typed, typed.toUpperCase(), typed.toLowerCase()] }, isActive: true, isdeleted: false });
  if (!student) return fail(res, 404, 'STUDENT_UNKNOWN', 'This enrolment number was not found');
  if (device.belongsTo && device.belongsTo !== student.studentId) return fail(res, 403, 'OTHER_STUDENT', 'This tablet belongs to another student. Ask the office.');
  if (!student.tabAccessEnabled) return fail(res, 403, 'ACCESS_OFF', 'Tablet access is switched off for this student. Ask the office.');
  if (await inUse(student, device)) return fail(res, 409, 'OTHER_TABLET', 'This student has another tablet. Ask the office.');
  const { studentId, name, enrollmentNumber, deviceId: before } = student;
  if (!req.body.confirm) return res.json({ success: true, data: { name, enrollmentNumber, assigned: false } });

  // Only if nobody was quicker
  const saved = await Student.updateOne({ studentId, deviceId: before ?? null }, { deviceId, deviceAssignedAt: new Date(), updatedBy: 'tablet' });
  if (saved.modifiedCount !== 1) return fail(res, 409, 'OTHER_TABLET', 'This student has another tablet. Ask the office.');
  await Device.updateOne({ deviceId }, { releasedAt: null, belongsTo: studentId });
  const policy = await PolicyGroup.findOne({ isActive: true, isdeleted: false, $or: [{ batches: student.batchId }, { isDefault: true }] }).sort({ isDefault: 1 });
  if (policy) await wsHandler.pushPolicyToDevice(deviceId, await setDevicePolicy(deviceId, policy.policyId, { studentId, commands: policy.commands, appliedBy: 'tablet', applyStatus: 'PENDING' }));
  if (before) await logActivity(before, 'STUDENT_UNMAPPED', { studentId, reason: 'new-tablet' }, studentId, 'mobile');
  await logActivity(deviceId, 'STUDENT_MAPPED', { studentId, policyName: policy?.name ?? null, by: 'tablet' }, studentId, 'mobile');
  logger.info(`[Device] ${deviceId} assigned to student ${studentId} on the tablet`);
  res.json({ success: true, data: { name, enrollmentNumber, assigned: true } });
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
  const { version, status, mode, controls, exam = null, batteryLevel, mdmVersion, androidVersion, serialNumber } = req.body;
  const facts = { batteryLevel, mdmVersion, androidVersion };
  Object.keys(facts).forEach((k) => facts[k] === undefined && delete facts[k]);
  // The old app had a button for this. A tablet that signs in with its own key has proved which one it is
  if (!req.device.isVerified) Object.assign(facts, { isVerified: true, verifiedAt: new Date() });
  await Device.updateOne({ deviceId }, { ...facts, lastSeen: new Date(), compliance: { version, status, mode, controls, exam, reportedAt: new Date() } });
  // Tablets that could not read their serial number when they were set up
  if (serialNumber && !req.device.serialNumber) {
    await Device.updateOne({ deviceId }, { serialNumber });
    req.device.serialNumber = serialNumber;
    await retirePrevious(req.device);
  }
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
