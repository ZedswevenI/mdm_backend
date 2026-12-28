import Device from '../models/Device.js';
import Student from '../models/Student.js';
import DeviceActivityLog, { ACTIVITY_TYPES_LIST } from '../models/DeviceAcitivity.model.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import logActivityHelper from '../helpers/activityLogger.js';
import wsHandler from '../helpers/wsHandler.js';

// ── POST /api/mob/device/log-activity ─────────────────────────────────────────
const logActivity = async (req, res, next) => {
  try {
    const { deviceId, logs } = req.body;

    // Authenticate device
    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.UNAUTHORIZED).json({
        success: false,
        message: 'Device not recognised — contact admin'
      });
    }

    // Find student mapped to device
    const student = await Student.findOne({ deviceId, isdeleted: false });

    // Bulk insert all logs
    const docs = logs.map((log) => ({
      deviceId,
      studentId: student?.studentId || null,
      activityType: log.activityType,
      meta: log.meta || {},
      source: 'mobile',
      createdAt: log.timestamp ? new Date(log.timestamp) : new Date()
    }));

    await DeviceActivityLog.insertMany(docs, { ordered: false });

    logger.info(`[MobDevice] ${logs.length} activity logs saved for device: ${deviceId}`);

    return res.status(constants.HTTP.OK).json({
      success: true,
      message: `${logs.length} activity logs saved`,
      data: { saved: logs.length }
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/mob/device/verify ───────────────────────────────────────────────
const verifyDevice = async (req, res, next) => {
  try {
    const { deviceId } = req.body;

    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not recognised — contact admin'
      });
    }

    // Idempotent: a repeat tap keeps the original verification time
    if (!device.isVerified) {
      device.isVerified = true;
      device.verifiedAt = new Date();
      await device.save();

      const student = await Student.findOne({ deviceId, isdeleted: false });
      logActivityHelper(deviceId, 'DEVICE_VERIFIED', {}, student?.studentId || null, 'mobile');
      wsHandler.broadcastToAdmins({
        event: 'DEVICE_VERIFIED',
        deviceId,
        verifiedAt: device.verifiedAt.toISOString()
      });
      logger.info(`[MobDevice] Device verified: ${deviceId}`);
    }

    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Device verified',
      data: { deviceId, isVerified: true, verifiedAt: device.verifiedAt }
    });
  } catch (err) {
    next(err);
  }
};

export default { logActivity, verifyDevice };
