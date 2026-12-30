import Device from '../models/Device.js';
import Student from '../models/Student.js';
import Batch from '../models/Batch.js';
import WhitelistedApp from '../models/whitelistedapp.model.js';
import DeviceActivityLog from '../models/DeviceAcitivity.model.js';
import wsHandler from '../helpers/wsHandler.js';
import constants from '../helpers/constants.js';
import { ACCESS_LOCK, hardLock, unlock } from '../helpers/deviceLock.js';
import logger from '../helpers/logger.js';
import { randomUUID } from 'crypto';

const DAY_MS = 86400000;
const INDIA_MS = 5.5 * 3600000;
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const fail = (res, status, message) => res.status(status).json({ success: false, message });
const today = () => new Date(Math.floor((Date.now() + INDIA_MS) / DAY_MS) * DAY_MS - INDIA_MS);

/** Students, tablets and classes together, as every page here needs them. */
const everything = async (batchId) => {
  const [students, devices, batches] = await Promise.all([
    Student.find({ isdeleted: false, isActive: true, ...(batchId && { batchId }) }).select('studentId name enrollmentNumber batchId deviceId -_id').lean(),
    Device.find({ isdeleted: false }).select('deviceId deviceName model serialNumber androidVersion mdmVersion batteryLevel lastSeen registeredAt keyThumbprint compliance lockStatus lockedBy -_id').lean(),
    Batch.find({ isdeleted: false }).select('batchId batchName -_id').lean()
  ]);
  const online = new Set(wsHandler.getConnectedDevices());
  for (const d of devices) Object.assign(d, { online: online.has(d.deviceId), isNew: !!d.keyThumbprint });
  return { students, devices, deviceById: new Map(devices.map((d) => [d.deviceId, d])), className: new Map(batches.map((b) => [b.batchId, b.batchName])) };
};

/** What staff should look at, one entry per tablet. Empty means that all is well. */
const troubles = (d, student, failedInstalls) => {
  const list = [];
  const failed = (d.compliance?.controls ?? []).filter((c) => c.status === 'FAILED');
  if (failed.length) list.push({ kind: 'rule', text: `Not active: ${failed.map((c) => c.key.replace(/^restrict\.no_/, '').replaceAll('_', ' ')).slice(0, 3).join(', ')}` });
  if (d.isNew && (d.compliance?.controls ?? []).some((c) => c.key === 'windowbar' && c.status === 'UNSUPPORTED' && /cable/.test(c.reason ?? ''))) list.push({ kind: 'cable', text: 'Not set up by cable: Samsung’s window bar is still there' });
  if (failedInstalls) list.push({ kind: 'install', text: `App not installed: ${[...failedInstalls].slice(0, 3).join(', ')}` });
  if (student && !d.online && Date.now() - new Date(d.lastSeen).getTime() > 3 * DAY_MS) list.push({ kind: 'offline', text: `Offline for ${Math.floor((Date.now() - new Date(d.lastSeen).getTime()) / DAY_MS)} days` });
  if (d.online && d.batteryLevel != null && d.batteryLevel <= 15) list.push({ kind: 'battery', text: `Battery ${d.batteryLevel}%` });
  if (d.isNew && !student && Date.now() - new Date(d.registeredAt).getTime() > DAY_MS) list.push({ kind: 'nobody', text: 'Set up, but nobody has it' });
  return list;
};

let kept = { at: 0 };
/** How far the change to the new app is, for each class, and which tablets need attention. */
export const overview = wrap(async (_req, res) => {
  if (Date.now() - kept.at < 15000) return res.json(kept.answer);
  const [{ students, devices: known, deviceById, className }, installs] = await Promise.all([
    everything(),
    DeviceActivityLog.aggregate([{ $match: { activityType: 'INSTALL_FAILED', createdAt: { $gt: new Date(Date.now() - DAY_MS) } } }, { $group: { _id: { d: '$deviceId', p: '$meta.packageName' } } }, { $limit: 5000 }], { maxTimeMS: 20000 })
  ]);
  const failedInstalls = new Map();
  for (const { _id } of installs) failedInstalls.set(_id.d, (failedInstalls.get(_id.d) ?? new Set()).add(_id.p ?? 'unknown'));
  const owner = new Map(students.filter((s) => s.deviceId).map((s) => [s.deviceId, s]));
  // Without a student and offline: mostly old entries of tablets that were set up again
  const devices = known.filter((d) => d.online || owner.has(d.deviceId));
  const attention = [];
  for (const d of devices) {
    const student = owner.get(d.deviceId);
    const problems = troubles(d, student, failedInstalls.get(d.deviceId));
    d.problem = problems.length > 0;
    if (problems.length) attention.push({ deviceId: d.deviceId, tablet: d.serialNumber || d.deviceName, model: d.model, student: student?.name ?? null, enrollmentNumber: student?.enrollmentNumber ?? null, className: className.get(student?.batchId) ?? null, online: d.online, problems });
  }
  const classes = new Map();
  for (const s of students) {
    const row = classes.get(s.batchId) ?? { batchId: s.batchId, className: className.get(s.batchId) ?? 'No class', students: 0, newApp: 0, oldApp: 0, none: 0, problems: 0, online: 0 };
    const d = s.deviceId && deviceById.get(s.deviceId);
    row.students++;
    row[!d ? 'none' : d.isNew ? 'newApp' : 'oldApp']++;
    if (d?.problem) row.problems++;
    if (d?.online) row.online++;
    classes.set(s.batchId, row);
  }
  const count = (test) => devices.filter(test).length;
  kept = {
    at: Date.now(),
    answer: {
      success: true,
      data: {
        totals: { tablets: devices.length, newApp: count((d) => d.isNew), oldApp: count((d) => !d.isNew), online: count((d) => d.online), free: count((d) => d.isNew && !owner.has(d.deviceId)), attention: attention.length, studentsWithout: students.filter((s) => !s.deviceId || !deviceById.has(s.deviceId)).length },
        classes: [...classes.values()].sort((a, b) => a.className.localeCompare(b.className, 'en', { numeric: true })),
        attention: attention.sort((a, b) => b.problems.length - a.problems.length).slice(0, 1000)
      }
    }
  };
  res.json(kept.answer);
});

/** Who is writing right now, and what happened in today's exams. */
export const examMonitor = wrap(async (req, res) => {
  const [{ students, deviceById, className }, events] = await Promise.all([
    everything(req.body.batchId),
    DeviceActivityLog.find({ activityType: { $in: ['EXAM_STARTED', 'EXAM_COMPLETED', 'EXAM_INTERRUPTED', 'EXAM_REFUSED'] }, createdAt: { $gte: today() } }).select('deviceId activityType meta createdAt -_id').sort({ createdAt: 1 }).limit(50000).maxTimeMS(20000).lean()
  ]);
  const history = new Map();
  for (const e of events) {
    const h = history.get(e.deviceId) ?? { interruptions: 0 };
    if (e.activityType === 'EXAM_STARTED') Object.assign(h, { startedAt: e.createdAt, title: e.meta?.title ?? h.title, missing: e.meta?.missing || null, completedAt: null, interruptions: 0 });
    if (e.activityType === 'EXAM_COMPLETED') Object.assign(h, { completedAt: e.createdAt, by: e.meta?.by });
    if (e.activityType === 'EXAM_INTERRUPTED') h.interruptions++;
    if (e.activityType === 'EXAM_REFUSED') h.refused = true;
    history.set(e.deviceId, h);
  }
  const rows = students.map((s) => {
    const d = s.deviceId && deviceById.get(s.deviceId);
    const h = (d && history.get(d.deviceId)) || { interruptions: 0 };
    const mode = d?.compliance?.mode;
    let state = 'not started';
    if (!d) state = 'no tablet';
    else if (!d.isNew) state = 'old app';
    else if (h.completedAt) state = 'finished';
    else if (h.startedAt) state = mode === 'EXAM' ? 'writing' : 'left';
    else if (mode === 'EXAM') state = 'writing';
    else if (mode === 'EXAM_READY') state = 'ready';
    return { studentId: s.studentId, name: s.name, enrollmentNumber: s.enrollmentNumber, className: className.get(s.batchId) ?? '', deviceId: d?.deviceId ?? null, online: d?.online ?? false, battery: d?.batteryLevel ?? null, state, title: h.title ?? null, startedAt: h.startedAt ?? null, completedAt: h.completedAt ?? null, endedBy: h.by ?? null, interruptions: h.interruptions, missing: h.missing ?? null };
  });
  const counts = {};
  for (const r of rows) counts[r.state] = (counts[r.state] ?? 0) + 1;
  res.json({ success: true, data: { at: new Date(), counts, rows } });
});

/** Which student tried what, in a period of at most 31 days. */
export const violations = wrap(async (req, res) => {
  const to = req.body.to ? new Date(req.body.to) : new Date();
  const from = req.body.from ? new Date(req.body.from) : new Date(to.getTime() - 7 * DAY_MS);
  if (!(to > from) || to - from > 32 * DAY_MS) return fail(res, 422, 'Choose a period of at most 31 days');
  const students = await Student.find({ isdeleted: false }).select('studentId name enrollmentNumber batchId deviceId deviceAssignedAt -_id').lean();
  // Got the tablet during the period: what happened on it before that was somebody else
  const later = students.filter((s) => s.deviceId && s.deviceAssignedAt > from && s.deviceAssignedAt < to);
  const count = (match) =>
    DeviceActivityLog.aggregate(
      [
        { $match: { activityType: { $in: constants.VIOLATIONS }, ...match } },
        { $group: { _id: { d: '$deviceId', s: '$studentId', t: '$activityType', p: '$meta.packageName' }, count: { $sum: 1 }, last: { $max: '$createdAt' } } },
        { $sort: { count: -1 } },
        { $limit: 20000 }
      ],
      { maxTimeMS: 60000, allowDiskUse: true }
    );
  const [all, sinceTheirs, apps, batches] = await Promise.all([
    count({ createdAt: { $gte: from, $lte: to } }),
    later.length ? count({ studentId: null, $or: later.map((s) => ({ deviceId: s.deviceId, createdAt: { $gte: s.deviceAssignedAt, $lte: to } })) }) : [],
    WhitelistedApp.find({ isdeleted: false }).select('packageName appName -_id').lean(),
    Batch.find({ isdeleted: false }).select('batchId batchName -_id').lean()
  ]);
  const [byId, byDevice] = [new Map(students.map((s) => [s.studentId, s])), new Map(students.filter((s) => s.deviceId).map((s) => [s.deviceId, s]))];
  const appName = new Map(apps.map((a) => [a.packageName, a.appName]));
  const className = new Map(batches.map((b) => [b.batchId, b.batchName]));
  const merged = new Map();
  // Older entries do not say who had the tablet. It is the present student since the day the student got it
  const settled = all.filter(({ _id }) => _id.s || !(byDevice.get(_id.d)?.deviceAssignedAt > from));
  for (const { _id, count, last } of [...settled, ...sinceTheirs]) {
    const s = _id.s ? byId.get(_id.s) : byDevice.get(_id.d);
    if (!s || (req.body.batchId && s.batchId !== req.body.batchId)) continue;
    const key = `${s.studentId}|${_id.t}|${_id.p ?? ''}`;
    const row = merged.get(key) ?? { studentId: s.studentId, name: s.name, enrollmentNumber: s.enrollmentNumber, className: className.get(s.batchId) ?? '', type: _id.t, app: appName.get(_id.p) ?? _id.p ?? '', count: 0, last };
    row.count += count;
    if (last > row.last) row.last = last;
    merged.set(key, row);
  }
  const rows = [...merged.values()].sort((a, b) => b.count - a.count);
  res.json({ success: true, data: { from, to, total: rows.length, rows: rows.slice(0, 5000) } });
});

/** One action for all tablets of a class. */
export const classAction = wrap(async (req, res) => {
  const { batchId, action, message } = req.body;
  if (action === 'MESSAGE' && !message?.trim()) return fail(res, 422, 'Write a message first');
  if (!(await Batch.exists({ batchId, isdeleted: false }))) return fail(res, 404, 'Class not found');
  const students = await Student.find({ batchId, deviceId: { $ne: null }, isdeleted: false, isActive: true }).select('deviceId').lean();
  const devices = await Device.find({ deviceId: { $in: students.map((s) => s.deviceId) }, isdeleted: false });
  const online = new Set(wsHandler.getConnectedDevices());
  const result = { tablets: devices.length, done: 0, offline: 0, oldApp: 0, skipped: 0 };
  for (const d of devices) {
    if (action === 'LOCK') {
      if (d.lockStatus === 'HARD_LOCK') { result.skipped++; continue; }
      await hardLock(d, req.user.userId, 'Class locked');
    } else if (action === 'UNLOCK') {
      // A student whose access was switched off stays locked
      if (d.lockStatus === 'UNLOCKED' || d.lockedBy === ACCESS_LOCK) { result.skipped++; continue; }
      await unlock(d, 'Class unlocked');
    } else {
      if (!d.keyThumbprint) { result.oldApp++; continue; }
      await wsHandler.sendCommandToDevice(d.deviceId, { commandId: randomUUID(), type: action, payload: action === 'MESSAGE' ? { text: message.trim() } : {} }, req.user.userId);
    }
    result[online.has(d.deviceId) ? 'done' : 'offline']++;
  }
  logger.info(`[Class] ${action} for ${batchId} by ${req.user.userId}: ${JSON.stringify(result)}`);
  res.json({ success: true, data: result });
});
