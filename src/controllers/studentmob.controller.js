import { v4 as uuidv4 } from 'uuid';
import Student from '../models/Student.js';
import Device from '../models/Device.js';
import PolicyGroup from '../models/PolicyGroup.js';
import { setDevicePolicy } from '../helpers/devicePolicy.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import logActivity from '../helpers/activityLogger.js';

// ── Device auth middleware helper ─────────────────────────────────────────────
// Used internally — checks deviceId exists in Device collection
const validateDevice = async (deviceId, res) => {
  if (!deviceId) {
    res.status(constants.HTTP.UNAUTHORIZED).json({
      success: false,
      message: 'deviceId is required'
    });
    return null;
  }
  const device = await Device.findOne({ deviceId, isdeleted: false });
  if (!device) {
    res.status(constants.HTTP.UNAUTHORIZED).json({
      success: false,
      message: 'Device not recognised — contact admin'
    });
    return null;
  }
  if (device.lockStatus === 'HARD_LOCK') {
    res.status(constants.HTTP.FORBIDDEN).json({
      success: false,
      message: 'Device is locked — contact admin'
    });
    return null;
  }
  return device;
};

// ── Helper — fetch policy for a batch ────────────────────────────────────────
const fetchPolicyForBatch = async (batchId) => {
  return await PolicyGroup.findOne({
    isActive: true,
    isdeleted: false,
    $or: [{ batches: { $in: [batchId] } }, { isDefault: true }]
  }).sort({ isDefault: 1 }); // batch policy wins over default
};

// ── Helper — extract allowed apps from policy commands ────────────────────────
// const extractAllowedApps = (commands) => {
//   const allowlistCmd = commands.find((c) => c.type === 'SET_APP_ALLOWLIST');
//   return allowlistCmd?.payload?.packages || [];
// };

const extractAllowedApps = (commands) => {
  const allowlistCmd = commands.find((c) => c.type === 'SET_APP_ALLOWLIST');
  if (!allowlistCmd) return [];
  if (allowlistCmd.payload?.apps?.length) {
    return allowlistCmd.payload.apps;
  }
  const pkgs = allowlistCmd.payload?.packages || [];
  return pkgs.map((p) => ({ packageName: p, appUrl: '' }));
};

const extractWallpaper = (commands) => {
  const wallpaperCmd = commands.find((c) => c.type === 'SET_WALLPAPER');
  return wallpaperCmd?.payload?.url || null;
};

// ── API 1 — POST /api/mob/student/verify ─────────────────────────────────────
const verifyStudent = async (req, res, next) => {
  try {
    const { enrollmentNumber, deviceId } = req.body;
    const device = await validateDevice(deviceId, res);
    if (!device) return;
    const student = await Student.findOne({
      enrollmentNumber,
      isdeleted: false
    });
    if (!student) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Student not found — check enrollment number'
      });
    }
    if (!student.tabAccessEnabled) {
      return res.status(constants.HTTP.FORBIDDEN).json({
        success: false,
        message: 'MDM access not enabled for this student — contact admin'
      });
    }
    if (student.deviceId && student.deviceId !== deviceId) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'Student is already mapped to a different device — contact admin'
      });
    }
    const mappingStatus = student.deviceId === deviceId ? 'ALREADY_MAPPED' : 'NOT_MAPPED';
    logger.info(`[MobStudent] Verify: ${enrollmentNumber} — device: ${deviceId} — status: ${mappingStatus}`);
    await logActivity(deviceId, 'STUDENT_VERIFY_ATTEMPT', { enrollmentNumber, mappingStatus }, student.studentId, 'mobile');
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        student: {
          studentId: student.studentId,
          name: student.name,
          enrollmentNumber: student.enrollmentNumber,
          batchId: student.batchId,
          tabAccessEnabled: student.tabAccessEnabled
        },
        mappingStatus
      }
    });
  } catch (err) {
    next(err);
  }
};

// ── API 2 — POST /api/mob/student/register-device ────────────────────────────
const registerDevice = async (req, res, next) => {
  try {
    const { enrollmentNumber, deviceId } = req.body;
    const device = await validateDevice(deviceId, res);
    if (!device) return;
    const student = await Student.findOne({
      enrollmentNumber,
      isdeleted: false
    });
    if (!student) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Student not found'
      });
    }
    if (!student.tabAccessEnabled) {
      return res.status(constants.HTTP.FORBIDDEN).json({
        success: false,
        message: 'MDM access not enabled for this student — contact admin'
      });
    }
    if (student.deviceId && student.deviceId !== deviceId) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'Student is already mapped to a different device — contact admin'
      });
    }
    const existingAssignment = await Student.findOne({
      deviceId,
      enrollmentNumber: { $ne: enrollmentNumber },
      isdeleted: false
    });
    if (existingAssignment) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: `Device already assigned to another student — contact admin`
      });
    }
    student.deviceId = deviceId;
    student.deviceAssignedAt = new Date();
    student.updatedBy = 'device-self-register';
    await student.save();
    const policy = await fetchPolicyForBatch(student.batchId);
    if (policy) {
      await setDevicePolicy(deviceId, policy.policyId, {
        studentId: student.studentId,
        commands: policy.commands,
        appliedBy: 'device-self-register',
        applyStatus: 'PENDING'
      });
    }
    await logActivity(deviceId, 'STUDENT_MAPPED', { enrollmentNumber, policyName: policy?.name || null }, student.studentId, 'mobile');
    const allowedApps = policy ? extractAllowedApps(policy.commands) : [];
    const wallpaperUrl = policy ? extractWallpaper(policy.commands) : null;
    logger.info(`[MobStudent] Device registered: ${deviceId} → student: ${enrollmentNumber} — ` + `policy: ${policy?.name || 'none'}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Device registered successfully',
      data: {
        student: {
          studentId: student.studentId,
          name: student.name,
          enrollmentNumber: student.enrollmentNumber,
          batchId: student.batchId,
          tabAccessEnabled: student.tabAccessEnabled,
          deviceAssignedAt: student.deviceAssignedAt
        },
        policy: policy
          ? {
              policyId: policy.policyId,
              name: policy.name,
              isDefault: policy.isDefault || false,
              commands: policy.commands,
              allowedApps,
              wallpaperUrl
            }
          : null
      }
    });
  } catch (err) {
    next(err);
  }
};

const fetchPolicy = async (req, res, next) => {
  try {
    const { enrollmentNumber, deviceId } = req.body;
    const device = await validateDevice(deviceId, res);
    if (!device) return;
    const student = await Student.findOne({ enrollmentNumber, isdeleted: false });
    if (!student) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Student not found'
      });
    }
    if (student.deviceId !== deviceId) {
      return res.status(constants.HTTP.FORBIDDEN).json({
        success: false,
        message: 'Device not mapped to this student — contact admin'
      });
    }
    if (!student.tabAccessEnabled) {
      return res.status(constants.HTTP.FORBIDDEN).json({
        success: false,
        message: 'MDM access not enabled for this student — contact admin'
      });
    }
    const policy = await fetchPolicyForBatch(student.batchId);
    if (policy) {
      await setDevicePolicy(deviceId, policy.policyId, { studentId: student.studentId, commands: policy.commands, applyStatus: 'PENDING' });
    }
    const allowedApps = policy ? extractAllowedApps(policy.commands) : [];
    const wallpaperUrl = policy ? extractWallpaper(policy.commands) : null;
    logger.info(`[MobStudent] Policy re-fetched: ${enrollmentNumber} — device: ${deviceId}`);
    await logActivity(deviceId, 'POLICY_FETCHED', { enrollmentNumber, policyName: policy?.name || null }, student.studentId, 'mobile');
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        student: {
          studentId: student.studentId,
          name: student.name,
          enrollmentNumber: student.enrollmentNumber,
          batchId: student.batchId,
          tabAccessEnabled: student.tabAccessEnabled
        },
        policy: policy
          ? {
              policyId: policy.policyId,
              name: policy.name,
              isDefault: policy.isDefault || false,
              commands: policy.commands,
              allowedApps,
              wallpaperUrl
            }
          : null
      }
    });
  } catch (err) {
    next(err);
  }
};

export default {
  verifyStudent,
  registerDevice,
  fetchPolicy
};
