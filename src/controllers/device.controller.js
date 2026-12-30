import Device from '../models/Device.js';
import CommandLog from '../models/CommandLog.js';
import wsHandler from '../helpers/wsHandler.js';
import constants from '../helpers/constants.js';
import DevicePolicy from '../models/DevicePolicy.js';
import DeviceActivityLog from '../models/DeviceAcitivity.model.js';
import Student from '../models/Student.js';
import logActivity from '../helpers/activityLogger.js';
import logger from '../helpers/logger.js';

const listDevices = async (req, res, next) => {
  try {
    const [devices, students] = await Promise.all([
      Device.find({ isdeleted: false }).select('-publicKey -compliance -policyHash -policyVersion -commandSeq').sort({ lastSeen: -1 }),
      Student.find({ isdeleted: false, deviceId: { $ne: null } }).select('studentId name enrollmentNumber tabAccessEnabled deviceId -_id').lean()
    ]);
    const owner = new Map(students.map(({ deviceId, ...s }) => [deviceId, s]));
    const connectedIds = wsHandler.getConnectedDevices();
    const result = devices.map((d) => ({
      ...d.toObject(),
      student: owner.get(d.deviceId) ?? null,
      connected: connectedIds.includes(d.deviceId)
    }));
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        total: result.length,
        connected: connectedIds.length,
        devices: result
      }
    });
  } catch (err) {
    next(err);
  }
};

const viewDevice = async (req, res, next) => {
  try {
    const { deviceId } = req.body;
    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: device
    });
  } catch (err) {
    next(err);
  }
};

const commandHistory = async (req, res, next) => {
  try {
    const { deviceId, limit = 100 } = req.body;
    const logs = await CommandLog.find({ deviceId, isdeleted: false }).sort({ sentAt: -1 }).limit(Number(limit));
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { total: logs.length, logs }
    });
  } catch (err) {
    next(err);
  }
};

const viewDevicePolicy = async (req, res, next) => {
  try {
    const { deviceId } = req.body;

    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }

    const devicePolicy = await DevicePolicy.findOne({
      deviceId,
      isdeleted: false
    }).sort({ lastAppliedAt: -1 });

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        device,
        policy: devicePolicy || null
      }
    });
  } catch (err) {
    next(err);
  }
};

const activityLog = async (req, res, next) => {
  try {
    const { deviceId, activityType, source, from, to, page = 1, limit = 50 } = req.body;

    if (deviceId && !(await Device.exists({ deviceId, isdeleted: false }))) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }

    // Without a deviceId, activity of all devices is listed
    const filter = deviceId ? { deviceId } : {};
    if (activityType) filter.activityType = activityType;
    if (source) filter.source = source;
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }

    const skip = (Number(page) - 1) * Number(limit);
    // Counting millions of entries takes long. The page must not wait for an exact number
    const count = Object.keys(filter).length ? DeviceActivityLog.countDocuments(filter).maxTimeMS(3000).catch(() => null) : DeviceActivityLog.estimatedDocumentCount();
    const [logs, counted] = await Promise.all([DeviceActivityLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)), count]);
    // Older entries do not say who had the tablet. It is the present student only since the day the student got it
    const owners = await Student.find({ deviceId: { $in: [...new Set(logs.filter((l) => !l.studentId).map((l) => l.deviceId))] }, isdeleted: false }).select('studentId deviceId deviceAssignedAt').lean();
    const owner = new Map(owners.map((s) => [s.deviceId, s]));
    for (const l of logs) {
      const s = !l.studentId && owner.get(l.deviceId);
      if (s && !(s.deviceAssignedAt > l.createdAt)) l.studentId = s.studentId;
    }
    const total = counted ?? skip + logs.length + (logs.length === Number(limit) ? 1 : 0);

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { total, page: Number(page), limit: Number(limit), logs }
    });
  } catch (err) {
    next(err);
  }
};

const activitySummary = async (req, res, next) => {
  try {
    const { deviceId, from, to } = req.body;
    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }
    const filter = { deviceId };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }
    const summary = await DeviceActivityLog.aggregate([{ $match: filter }, { $group: { _id: '$activityType', count: { $sum: 1 }, lastOccurred: { $max: '$createdAt' } } }, { $sort: { count: -1 } }]);
    const total = summary.reduce((acc, s) => acc + s.count, 0);
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { deviceId, total, summary }
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Soft-deletes a device. Its command/activity history is kept, the mapped student is
 * released, its policies are retired and its live socket is closed. A deleted device
 * is refused at the WebSocket, so it cannot reappear on its own; a factory reset gives
 * the device a new ID and it enrols as a new record.
 */
const deleteDevice = async (req, res, next) => {
  try {
    const { deviceId, force = false } = req.body;
    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }
    // Once deleted, a tablet that is still managed stays restricted and can no longer be reached
    if (!device.releasedAt && !force) {
      return res.status(constants.HTTP.CONFLICT).json({
        success: false,
        code: 'NOT_RELEASED',
        message: 'This tablet is still managed. Use Remove MDM or Factory Reset first.'
      });
    }

    const student = await Student.findOne({ deviceId, isdeleted: false });
    if (student) {
      student.deviceId = null;
      student.deviceAssignedAt = null;
      student.updatedBy = req.user.userId;
      await student.save();
      logActivity(deviceId, 'STUDENT_UNMAPPED', { studentId: student.studentId, reason: 'device-deleted' }, student.studentId, 'system');
    }

    await DevicePolicy.updateMany({ deviceId, isdeleted: false }, { isdeleted: true });

    device.isdeleted = true;
    device.connected = false;
    await device.save();

    const wasOnline = wsHandler.disconnectDevice(deviceId, 'Device removed by admin');
    logActivity(deviceId, 'DEVICE_DELETED', { deletedBy: req.user.userId, wasOnline }, student?.studentId || null, 'system');
    wsHandler.broadcastToAdmins({ event: 'DEVICE_DELETED', deviceId });
    logger.info(`[Device] Deleted ${deviceId} by ${req.user.userId} (student released: ${!!student}, wasOnline: ${wasOnline})`);

    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Device deleted',
      data: { deviceId, studentReleased: student?.studentId || null, wasOnline }
    });
  } catch (err) {
    next(err);
  }
};

export default {
  deleteDevice,
  listDevices,
  viewDevice,
  commandHistory,
  viewDevicePolicy,
  activitySummary,
  activityLog
};
