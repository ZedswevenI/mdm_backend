import { v4 as uuidv4 } from 'uuid';
import Device from '../models/Device.js';
import Student from '../models/Student.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import wsHandler from '../helpers/wsHandler.js';
import logActivity from '../helpers/activityLogger.js';

// ── POST /api/ext/device/lock ─────────────────────────────────────────────────
const lockDevice = async (req, res, next) => {
  try {
    const { deviceId, lockType = 'SOFT_LOCK', reason = '' } = req.body;

    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }

    if (device.lockStatus === lockType) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: `Device is already ${lockType}`
      });
    }

    // Find student mapped to device
    const student = await Student.findOne({ deviceId, isdeleted: false });

    // Commands to push based on lock type
    const commands = [{ commandId: uuidv4(), type: 'LOCK_SCREEN', payload: {} }];

    if (lockType === 'HARD_LOCK') {
      commands.push({ commandId: uuidv4(), type: 'DISABLE_MDM_LAUNCHER', payload: {} }, { commandId: uuidv4(), type: 'HIDE_ALL_APPS', payload: {} }, { commandId: uuidv4(), type: 'DISABLE_STATUS_BAR', payload: {} });
      // Disable tab access on student
      if (student) {
        student.tabAccessEnabled = false;
        student.updatedBy = 'external-api';
        await student.save();
      }
    }

    // Push commands to device
    let commandsSent = false;
    for (const cmd of commands) {
      const sent = await wsHandler.sendCommandToDevice(deviceId, cmd);
      if (sent) commandsSent = true;
    }

    // Update device lock status
    device.lockStatus = lockType;
    device.lockReason = reason;
    device.lockedAt = new Date();
    device.lockedBy = 'external-api';
    await device.save();

    // Log activity
    await logActivity(deviceId, 'DEVICE_LOCKED', { lockType, reason, commandsSent }, student?.studentId || null, 'external');

    logger.info(`[Ext] Device ${deviceId} locked (${lockType}) — reason: ${reason}`);

    return res.status(constants.HTTP.OK).json({
      success: true,
      message: `Device ${lockType === 'HARD_LOCK' ? 'hard' : 'soft'} locked successfully`,
      data: {
        deviceId,
        lockType,
        lockReason: reason,
        lockedAt: device.lockedAt,
        commandsSent,
        deviceOnline: commandsSent
      }
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/ext/device/unlock ───────────────────────────────────────────────
const unlockDevice = async (req, res, next) => {
  try {
    const { deviceId, reason = '' } = req.body;

    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }

    if (device.lockStatus === 'UNLOCKED') {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'Device is already unlocked'
      });
    }

    const wasHardLocked = device.lockStatus === 'HARD_LOCK';
    const student = await Student.findOne({ deviceId, isdeleted: false });

    // Restore commands based on previous lock type
    const commands = [];
    if (wasHardLocked) {
      commands.push({ commandId: uuidv4(), type: 'ENABLE_MDM_LAUNCHER', payload: {} }, { commandId: uuidv4(), type: 'SHOW_ALL_APPS', payload: {} }, { commandId: uuidv4(), type: 'ENABLE_STATUS_BAR', payload: {} });
      // Re-enable tab access on student
      if (student) {
        student.tabAccessEnabled = true;
        student.updatedBy = 'external-api';
        await student.save();
      }
    }

    // Push restore commands
    let commandsSent = false;
    for (const cmd of commands) {
      const sent = await wsHandler.sendCommandToDevice(deviceId, cmd);
      if (sent) commandsSent = true;
    }

    // Update device lock status
    device.lockStatus = 'UNLOCKED';
    device.lockReason = reason;
    device.lockedAt = null;
    device.lockedBy = null;
    await device.save();

    // Log activity
    await logActivity(deviceId, 'DEVICE_UNLOCKED', { reason, commandsSent }, student?.studentId || null, 'external');

    logger.info(`[Ext] Device ${deviceId} unlocked — reason: ${reason}`);

    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Device unlocked successfully',
      data: {
        deviceId,
        lockReason: reason,
        commandsSent,
        deviceOnline: commandsSent
      }
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/ext/device/lock-status ─────────────────────────────────────────
const lockStatus = async (req, res, next) => {
  try {
    const { deviceId } = req.body;

    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }

    const student = await Student.findOne({ deviceId, isdeleted: false });
    const connectedIds = wsHandler.getConnectedDevices();

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        deviceId,
        lockStatus: device.lockStatus || 'UNLOCKED',
        lockReason: device.lockReason || null,
        lockedAt: device.lockedAt || null,
        lockedBy: device.lockedBy || null,
        isOnline: connectedIds.includes(deviceId),
        student: student
          ? {
              studentId: student.studentId,
              name: student.name,
              enrollmentNumber: student.enrollmentNumber,
              tabAccessEnabled: student.tabAccessEnabled
            }
          : null
      }
    });
  } catch (err) {
    next(err);
  }
};

export default {
  lockDevice,
  unlockDevice,
  lockStatus
};
