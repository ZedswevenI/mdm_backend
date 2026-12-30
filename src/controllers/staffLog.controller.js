import StaffLog from '../models/StaffLog.js';
import Device from '../models/Device.js';
import Student from '../models/Student.js';
import PolicyGroup from '../models/PolicyGroup.js';
import User from '../models/User.js';
import Batch from '../models/Batch.js';

/** Ids mean nothing to a reader, so the current names go along with them. */
const namesFor = async (entries) => {
  const ids = (field) => [...new Set(entries.map((e) => e.details?.[field]).filter(Boolean))];
  const [students, policies, users, devices, batches] = await Promise.all([
    Student.find({ $or: [{ studentId: { $in: ids('studentId') } }, { deviceId: { $in: ids('deviceId') } }] }).select('studentId deviceId name').lean(),
    PolicyGroup.find({ policyId: { $in: ids('policyId') } }).select('policyId name').lean(),
    User.find({ userId: { $in: ids('userId') } }).select('userId full_name').lean(),
    Device.find({ deviceId: { $in: ids('deviceId') } }).select('deviceId deviceName').lean(),
    Batch.find({ batchId: { $in: ids('batchId') } }).select('batchId batchName').lean()
  ]);
  const names = {};
  for (const d of devices) if (d.deviceName) names[d.deviceId] = d.deviceName;
  for (const s of students) {
    names[s.studentId] = s.name;
    if (s.deviceId) names[s.deviceId] = `${names[s.deviceId] ?? 'Tablet'} (now with ${s.name})`;
  }
  for (const b of batches) names[b.batchId] = b.batchName;
  for (const p of policies) names[p.policyId] = p.name;
  for (const u of users) names[u.userId] = u.full_name;
  return names;
};

const list = async (req, res, next) => {
  try {
    const { userId, action, result, from, to, page = 1, limit = 50 } = req.body;
    const filter = {};
    if (userId) filter.userId = userId;
    if (action) filter.action = action;
    if (result) filter.result = result;
    if (from || to) filter.at = { ...(from && { $gte: new Date(from) }), ...(to && { $lte: new Date(to) }) };
    const [entries, total] = await Promise.all([
      StaffLog.find(filter).select('-_id -__v').sort({ at: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      StaffLog.countDocuments(filter)
    ]);
    return res.json({ success: true, data: { total, page, entries, names: await namesFor(entries) } });
  } catch (err) {
    next(err);
  }
};

export default { list };
