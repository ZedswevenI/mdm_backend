import DeviceActivityLog from '../models/DeviceAcitivity.model.js';
import Student from '../models/Student.js';
import logger from './logger.js';

/**
 * Log a device activity
 * @param {string} deviceId
 * @param {string} activityType - one of ACTIVITY_TYPES_LIST
 * @param {object} meta - extra details
 * @param {string|null} studentId - student mapped at time of activity. Without one, whoever has the tablet now is written down
 * @param {string} source - 'system' | 'mobile' | 'external' | 'websocket'
 */
const logActivity = async (deviceId, activityType, meta = {}, studentId = null, source = 'system') => {
  try {
    await DeviceActivityLog.create({
      deviceId,
      studentId: studentId ?? (await Student.findOne({ deviceId, isdeleted: false }).select('studentId').lean())?.studentId ?? null,
      activityType,
      meta,
      source
    });
  } catch (err) {
    // Never throw — logging must never break the main flow
    logger.error(`[ActivityLog] Failed to log ${activityType} for device ${deviceId}: ${err.message}`);
  }
};

export default logActivity;
