import AppRefresh from '../models/AppRefresh.js';
import Batch from '../models/Batch.js';
import Device from '../models/Device.js';
import Exam from '../models/Exam.js';
import Student from '../models/Student.js';
import WhitelistedApp from '../models/whitelistedapp.model.js';
import { currentDevicePolicy } from '../helpers/devicePolicy.js';
import { sha256, signEnvelope } from './crypto.js';

const EXAM_HORIZON_MS = 14 * 86400000;
const REFRESH_DAYS = 30;
export const AGENT = 'com.z7i.mdm';

/** Turns a policy's command list into settings. Order and contradictions no longer matter. */
export const classroomFrom = (commands) => {
  const last = (type) => commands.filter((c) => c.type === type).at(-1)?.payload;
  const on = (yes, no, fallback) => {
    const found = commands.filter((c) => c.type === yes || c.type === no).at(-1);
    return found ? found.type === yes : fallback;
  };
  const names = (list) => (list ?? []).map((a) => (typeof a === 'string' ? a : a.packageName)).filter(Boolean);
  const allowlist = last('SET_APP_ALLOWLIST');
  const schedule = last('SET_SCHEDULE');
  return {
    kiosk: on('ENABLE_MDM_LAUNCHER', 'DISABLE_MDM_LAUNCHER', true),
    packages: names(allowlist?.apps ?? allowlist?.packages),
    // Never for students, whatever an older policy says
    blockCapture: true,
    blockCamera: on('BLOCK_CAMERA', 'ALLOW_CAMERA', false),
    blockBluetooth: on('BLOCK_BLUETOOTH', 'ALLOW_BLUETOOTH', false),
    blockVolume: on('DISABLE_VOLUME_BUTTONS', 'ENABLE_VOLUME_BUTTONS', false),
    studentPin: on('ENABLE_STUDENT_PIN', 'DISABLE_STUDENT_PIN', true),
    volume: last('SET_VOLUME')?.level ?? null,
    brightness: last('SET_BRIGHTNESS')?.level ?? null,
    wallpaper: last('SET_WALLPAPER')?.url ?? null,
    schedule: schedule ? { timeZone: schedule.timeZone, periods: schedule.periods, afterHoursPackages: names(schedule.afterHoursApps) } : null
  };
};

const compile = async (device) => {
  const [student, policy] = await Promise.all([Student.findOne({ deviceId: device.deviceId, isdeleted: false }).lean(), currentDevicePolicy(device.deviceId)]);
  const batch = student?.batchId ? await Batch.findOne({ batchId: student.batchId, isdeleted: false }).select('batchName').lean() : null;
  const now = Date.now();
  const exams = student
    ? await Exam.find({ batches: student.batchId, status: 'scheduled', endsAt: { $gt: new Date(now) }, startsAt: { $lt: new Date(now + EXAM_HORIZON_MS) } }).sort({ startsAt: 1 }).limit(20).lean()
    : [];
  const classroom = classroomFrom(policy?.commands ?? []);
  const wanted = [...new Set([AGENT, ...classroom.packages, ...(classroom.schedule?.afterHoursPackages ?? []), ...exams.flatMap((e) => [e.packageName, ...e.extraPackages])])];
  const catalog = await WhitelistedApp.find({ packageName: { $in: wanted }, isdeleted: false }).sort({ packageName: 1 }).lean();
  const refreshes = await AppRefresh.aggregate([
    { $match: { packageName: { $in: wanted }, createdAt: { $gt: new Date(now - REFRESH_DAYS * 86400000) }, $or: [{ batches: { $size: 0 } }, { batches: student?.batchId ?? '' }] } },
    { $group: { _id: '$packageName', at: { $max: '$createdAt' } } },
    { $sort: { _id: 1 } }
  ]);
  return {
    student: student ? { name: student.name, enrollmentNumber: student.enrollmentNumber, batch: batch?.batchName ?? '' } : null,
    lock: { locked: device.lockStatus === 'HARD_LOCK', message: device.lockStatus === 'HARD_LOCK' ? device.lockReason || '' : '' },
    classroom,
    exams: exams.map((e) => ({
      id: e.examId,
      title: e.title,
      package: e.packageName,
      extraPackages: e.extraPackages,
      opensAt: e.startsAt.getTime() - e.entryMinutes * 60000,
      startsAt: e.startsAt.getTime(),
      endsAt: e.endsAt.getTime(),
      mandatory: e.mandatory,
      appMayFinish: e.appMayFinish,
      minBattery: e.minBattery,
      blockCamera: e.blockCamera,
      blockBluetooth: e.blockBluetooth
    })),
    // Google account ids (digits), the same for all tablets of the school
    resetAccounts: (process.env.RESET_PROTECTION_ACCOUNTS || '').split(',').map((v) => v.trim()).filter((v) => /^\d{10,30}$/.test(v)),
    // Only checked files can be installed: the tablet compares both values
    releases: catalog.filter((a) => a.appUrl && a.sha256 && a.signerSha256).map((a) => ({ package: a.packageName, url: a.appUrl, sha256: a.sha256, signerSha256: a.signerSha256, clearOnUpdate: a.clearOnUpdate === true })),
    examApps: catalog.filter((a) => a.examApp === true).map((a) => a.packageName),
    refreshes: refreshes.map((r) => ({ package: r._id, at: r.at.getTime() }))
  };
};

/** The signed policy for one tablet. The version rises only when the content changes. */
export const signedPolicy = async (device) => {
  const content = await compile(device);
  const hash = sha256(JSON.stringify(content));
  let version = device.policyVersion;
  if (hash !== device.policyHash) {
    const updated = await Device.findOneAndUpdate({ deviceId: device.deviceId, policyVersion: version }, { $set: { policyHash: hash }, $inc: { policyVersion: 1 } }, { returnDocument: 'after' });
    if (!updated) return signedPolicy(await Device.findOne({ deviceId: device.deviceId }));
    version = updated.policyVersion;
  }
  return { version, envelope: signEnvelope('mdm-policy', { aud: device.deviceId, version, iat: Date.now(), content }) };
};
