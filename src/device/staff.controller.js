import AppRefresh from '../models/AppRefresh.js';
import { AGENT } from './compiler.js';
import { randomInt } from 'crypto';
import Device from '../models/Device.js';
import EnrollmentToken from '../models/EnrollmentToken.js';
import Exam from '../models/Exam.js';
import Student from '../models/Student.js';
import WhitelistedApp from '../models/whitelistedapp.model.js';
import logActivity from '../helpers/activityLogger.js';
import logger from '../helpers/logger.js';
import wsHandler from '../helpers/wsHandler.js';
import { CODE_WINDOW_MS, CODES_PER_WINDOW, recoveryCode, sha256 } from './crypto.js';
import { inspectApk } from './apk.js';

const fail = (res, status, message) => res.status(status).json({ success: false, message });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
// No letters or digits that look alike, since staff may have to type it
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const createEnrollmentToken = async ({ createdBy, label = '', maxUses = 1, hours = 24, deviceId = null }) => {
  const token = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  const expiresAt = new Date(Date.now() + hours * 3600000);
  await EnrollmentToken.create({ tokenHash: sha256(token), label, maxUses, expiresAt, deviceId, createdBy });
  return { token: token.match(/.{4}/g).join('-'), expiresAt };
};

export const createToken = wrap(async (req, res) => {
  const { deviceId } = req.body;
  if (deviceId && !(await Device.exists({ deviceId, isdeleted: false }))) return fail(res, 404, 'Device not found');
  const data = await createEnrollmentToken({ ...req.body, maxUses: deviceId ? 1 : req.body.maxUses, createdBy: req.user.userId });
  logger.info(`[Enroll] Code created by ${req.user.userId}`);
  res.status(201).json({ success: true, data });
});

export const revokeTokens = wrap(async (req, res) => {
  const r = await EnrollmentToken.updateMany({ revokedAt: null, expiresAt: { $gt: new Date() } }, { revokedAt: new Date() });
  logger.info(`[Enroll] ${r.modifiedCount} open codes withdrawn by ${req.user.userId}`);
  res.json({ success: true, data: { revoked: r.modifiedCount } });
});

/** Every call gives another code. Using one on the tablet ends all codes made before it. */
export const createRecoveryCode = wrap(async (req, res) => {
  const { deviceId, purpose, reason } = req.body;
  const now = Date.now();
  const window = Math.floor(now / CODE_WINDOW_MS);
  const last = `staffCodes.${purpose}`;
  const has = { deviceId, isdeleted: false, recoverySecret: { $ne: null } };
  // In one step each, so that two administrators never get the same code
  const change = (filter, update) => Device.findOneAndUpdate({ ...has, ...filter }, update, { returnDocument: 'after' }).select('+recoverySecret +staffCodes');
  const device =
    (await change({ [`${last}.window`]: window, [`${last}.nth`]: { $lt: CODES_PER_WINDOW - 1 } }, { $inc: { [`${last}.nth`]: 1 } })) ??
    (await change({ [`${last}.window`]: { $ne: window } }, { $set: { [last]: { window, nth: 0 } } })) ??
    (await change({ [`${last}.window`]: window, [`${last}.nth`]: { $lt: CODES_PER_WINDOW - 1 } }, { $inc: { [`${last}.nth`]: 1 } }));
  if (!device) return (await Device.exists(has)) ? fail(res, 429, 'Too many codes for this tablet. Try again in a few minutes') : fail(res, 404, 'This tablet has no recovery code');
  await logActivity(deviceId, 'RECOVERY_CODE_CREATED', { purpose, reason, by: req.user.userId }, null, 'system');
  const code = recoveryCode(device.recoverySecret, purpose, now, device.staffCodes[purpose].nth);
  res.json({ success: true, data: { code, validMinutes: 15, validUntil: new Date((window + 2) * CODE_WINDOW_MS) } });
});

const notifyBatches = async (batches) => {
  const students = await Student.find({ batchId: { $in: batches }, deviceId: { $ne: null }, isdeleted: false }).select('deviceId').lean();
  students.forEach((s) => wsHandler.notifySync(s.deviceId));
};

export const createExam = wrap(async (req, res) => {
  const startsAt = new Date(req.body.startsAt);
  const endsAt = new Date(req.body.endsAt);
  if (!(endsAt > startsAt) || endsAt < new Date() || endsAt - startsAt > 12 * 3600000) return fail(res, 422, 'An exam must end after it starts, in the future, and last at most 12 hours');
  const { packageName, extraPackages = [], batches } = req.body;
  const packages = [...new Set([packageName, ...extraPackages])];
  const checked = await WhitelistedApp.countDocuments({ packageName: { $in: packages }, isdeleted: false, sha256: { $ne: null } });
  if (checked !== packages.length) return fail(res, 422, 'Every exam app must be in the app catalog with a checked file');
  if (await Exam.exists({ batches: { $in: batches }, status: 'scheduled', startsAt: { $lt: endsAt }, endsAt: { $gt: startsAt } })) return fail(res, 409, 'One of these batches already has an exam at that time');
  const exam = await Exam.create({ ...req.body, startsAt, endsAt, createdBy: req.user.userId });
  logger.info(`[Exam] ${exam.examId} created by ${req.user.userId}`);
  await notifyBatches(batches);
  res.status(201).json({ success: true, data: exam });
});

export const listExams = wrap(async (_req, res) => {
  const exams = await Exam.find({}).sort({ startsAt: -1 }).limit(200).lean();
  res.json({ success: true, data: { exams } });
});

/** Also ends a running exam: tablets return to classroom rules when they next hear from the server. */
export const cancelExam = wrap(async (req, res) => {
  const exam = await Exam.findOneAndUpdate({ examId: req.body.examId, status: 'scheduled' }, { status: 'cancelled' });
  if (!exam) return fail(res, 404, 'Exam not found');
  logger.info(`[Exam] ${exam.examId} cancelled by ${req.user.userId}`);
  await notifyBatches(exam.batches);
  res.json({ success: true });
});

/** Deletes an app's data once on the tablets of these batches, or on all. Students are logged out of it; what was not sent is lost. */
export const refreshApp = wrap(async (req, res) => {
  const { packageName, batches = [] } = req.body;
  if (packageName === AGENT) return fail(res, 422, 'The MDM app cannot be refreshed');
  await AppRefresh.create({ packageName, batches, createdBy: req.user.userId });
  logger.info(`[Apps] Refresh of ${packageName} for ${batches.length ? `${batches.length} batches` : 'all tablets'} by ${req.user.userId}`);
  if (batches.length) await notifyBatches(batches);
  else wsHandler.notifyAllSync();
  res.status(201).json({ success: true });
});

export const setAppOptions = wrap(async (req, res) => {
  const { appId, ...changes } = req.body;
  const app = await WhitelistedApp.findOneAndUpdate({ appId, isdeleted: false }, { ...changes, updatedBy: req.user.userId }, { returnDocument: 'after' });
  if (!app) return fail(res, 404, 'App not found');
  wsHandler.notifyAllSync();
  res.json({ success: true, data: { packageName: app.packageName, clearOnUpdate: app.clearOnUpdate, examApp: app.examApp } });
});

/** Downloads the catalog file once and records its hash and signer. Tablets install nothing else. */
export const checkApp = wrap(async (req, res) => {
  const app = await WhitelistedApp.findOne({ appId: req.body.appId, isdeleted: false });
  if (!app) return fail(res, 404, 'App not found');
  const result = await inspectApk(app.appUrl);
  if (app.signerSha256 && app.signerSha256 !== result.signerSha256 && !req.body.acceptNewSigner) return fail(res, 409, 'This file is signed with a different key than before');
  Object.assign(app, result, { checkedAt: new Date(), checkedBy: req.user.userId });
  await app.save();
  logger.info(`[Apps] ${app.packageName} checked by ${req.user.userId}`);
  wsHandler.notifyAllSync();
  res.json({ success: true, data: { packageName: app.packageName, ...result } });
});
