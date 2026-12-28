import DeviceActivityLog from '../models/DeviceAcitivity.model.js';
import logger from './logger.js';

/**
 * Log a device activity
 * @param {string} deviceId
 * @param {string} activityType - one of ACTIVITY_TYPES_LIST
 * @param {object} meta - extra details
 * @param {string|null} studentId - student mapped at time of activity
 * @param {string} source - 'system' | 'mobile' | 'external' | 'websocket'
 */
const logActivity = async (deviceId, activityType, meta = {}, studentId = null, source = 'system') => {
  try {
    await DeviceActivityLog.create({
      deviceId,
      studentId,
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
