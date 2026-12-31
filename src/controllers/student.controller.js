import { v4 as uuidv4 } from 'uuid';
import Student from '../models/Student.js';
import Batch from '../models/Batch.js';
import Device from '../models/Device.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import escapeRegex from '../helpers/escapeRegex.js';
import wsHandler from '../helpers/wsHandler.js';
import PolicyGroup from '../models/PolicyGroup.js';
import DevicePolicy from '../models/DevicePolicy.js';
import logActivity from '../helpers/activityLogger.js';
import { setDevicePolicy } from '../helpers/devicePolicy.js';
import { ACCESS_LOCK, hardLock, unlock } from '../helpers/deviceLock.js';
import { fetchAllEnrollmentNumbers, fetchProfilesBatch } from '../helpers/imsClient.js';

const syncStudents = async (req, res, next) => {
  try {
    const { batchId, confirmLargeChange = false } = req.body;
    const now = new Date();
    let imsEnrollmentNos;
    try {
      imsEnrollmentNos = await fetchAllEnrollmentNumbers();
    } catch (err) {
      return res.status(constants.HTTP.SERVICE_UNAVAILABLE).json({
        success: false,
        message: `IMS connection failed: ${err.message}`
      });
    }
    logger.info(`[Student] IMS returned ${imsEnrollmentNos.length} enrollment numbers`);
    // A fault in the student system must not switch every student off
    const active = await Student.countDocuments({ isActive: true, isdeleted: false });
    const leaving = await Student.countDocuments({ enrollmentNumber: { $nin: imsEnrollmentNos }, isActive: true, isdeleted: false });
    const isEmpty = imsEnrollmentNos.length === 0;
    if (isEmpty || (leaving > Math.max(20, active * 0.05) && !confirmLargeChange)) {
      return res.status(constants.HTTP.CONFLICT).json({
        success: false,
        code: isEmpty ? 'EMPTY_LIST' : 'LARGE_CHANGE',
        message: isEmpty ? 'The student system returned no students. Nothing was changed.' : `This would deactivate ${leaving} of ${active} active students. Nothing was changed.`
      });
    }
    await Student.updateMany({ enrollmentNumber: { $in: imsEnrollmentNos }, missingFromIms: true, isdeleted: false }, { isActive: true, missingFromIms: false, lastSyncedAt: now });
    const existingStudents = await Student.find({
      enrollmentNumber: { $in: imsEnrollmentNos },
      isdeleted: false
    }).select('enrollmentNumber');
    const existingSet = new Set(existingStudents.map((s) => s.enrollmentNumber));
    const newEnrollmentNos = imsEnrollmentNos.filter((no) => !existingSet.has(no));
    logger.info(`[Student] ${existingSet.size} already in DB, ${newEnrollmentNos.length} new to fetch`);
    let newProfiles = [];
    if (newEnrollmentNos.length > 0) {
      try {
        newProfiles = await fetchProfilesBatch(newEnrollmentNos);
      } catch (err) {
        return res.status(constants.HTTP.SERVICE_UNAVAILABLE).json({
          success: false,
          message: `IMS profile fetch failed: ${err.message}`
        });
      }
    }
    let batchesUpserted = 0;
    const batchMap = new Map();
    for (const profile of newProfiles) {
      if (!profile.batch) continue;
      const { batchId: imsBatchId, batchName, batchCode } = profile.batch;
      await Batch.findOneAndUpdate(
        { batchId: imsBatchId },
        {
          batchId: imsBatchId,
          batchName: batchName,
          batchCode: batchCode || '',
          isActive: true,
          isdeleted: false
        },
        { upsert: true, new: true }
      );
      batchMap.set(profile.admissionNo, imsBatchId);
      batchesUpserted++;
    }
    let studentsUpserted = 0;
    for (const profile of newProfiles) {
      const resolvedBatchId = batchMap.get(profile.admissionNo) || null;
      if (batchId && resolvedBatchId !== batchId) continue;
      await Student.findOneAndUpdate(
        { enrollmentNumber: profile.admissionNo },
        {
          name: profile.name,
          email: profile.email || null,
          phone: profile.phone || null,
          batchId: resolvedBatchId,
          isActive: profile.status === 'ACTIVE',
          tabAccessEnabled: !profile.isTabletBlocked,
          lastSyncedAt: now,
          syncSource: 'ims',
          isdeleted: false
        },
        { upsert: true, new: true }
      );
      studentsUpserted++;
    }
    const imsSet = new Set(imsEnrollmentNos);
    const deactivated = await Student.updateMany(
      {
        enrollmentNumber: { $nin: Array.from(imsSet) },
        isActive: true,
        isdeleted: false
      },
      {
        isActive: false,
        missingFromIms: true,
        lastSyncedAt: now,
        syncSource: 'ims'
      }
    );
    logger.info(`[Student] Sync complete — new: ${studentsUpserted}, ` + `batches: ${batchesUpserted}, ` + `deactivated: ${deactivated.modifiedCount}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Sync completed successfully',
      data: {
        imsTotal: imsEnrollmentNos.length,
        alreadyInDB: existingSet.size,
        newFetched: newProfiles.length,
        studentsUpserted,
        batchesUpserted,
        deactivated: deactivated.modifiedCount,
        syncedAt: now
      }
    });
  } catch (err) {
    next(err);
  }
};

const listStudents = async (req, res, next) => {
  try {
    const { batchId, deviceId, isActive, search, page = 1, limit = 50 } = req.body;
    const filter = { isdeleted: false };
    if (batchId) filter.batchId = batchId;
    if (deviceId) filter.deviceId = deviceId;
    if (isActive !== undefined) filter.isActive = isActive;
    if (search) {
      filter.$or = [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { enrollmentNumber: { $regex: escapeRegex(search), $options: 'i' } }, { email: { $regex: escapeRegex(search), $options: 'i' } }];
    }
    const skip = (Number(page) - 1) * Number(limit);
    const total = await Student.countDocuments(filter);
    const students = await Student.find(filter).sort({ name: 1 }).skip(skip).limit(Number(limit));
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        total,
        page: Number(page),
        limit: Number(limit),
        students
      }
    });
  } catch (err) {
    next(err);
  }
};

const viewStudent = async (req, res, next) => {
  try {
    const { studentId } = req.body;
    const student = await Student.findOne({ studentId, isdeleted: false });
    if (!student) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    let device = null;
    if (student.deviceId) {
      device = await Device.findOne({ deviceId: student.deviceId, isdeleted: false });
    }
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { student, device }
    });
  } catch (err) {
    next(err);
  }
};

const assignDevice = async (req, res, next) => {
  try {
    const { studentId, deviceId } = req.body;
    const student = await Student.findOne({ studentId, isdeleted: false });
    if (!student) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Student not found'
      });
    }
    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }
    // One student, one tablet
    if (student.deviceId && student.deviceId !== deviceId && (await Device.exists({ deviceId: student.deviceId, isdeleted: false }))) {
      return res.status(constants.HTTP.CONFLICT).json({ success: false, message: 'This student already has a tablet. Unassign that one first.' });
    }
    const existingAssignment = await Student.findOne({
      deviceId,
      studentId: { $ne: studentId },
      isdeleted: false
    });
    if (existingAssignment) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: `Device is already assigned to student: ${existingAssignment.name} (${existingAssignment.enrollmentNumber})`
      });
    }
    student.deviceId = deviceId;
    student.deviceAssignedAt = new Date();
    student.updatedBy = req.user.userId;
    await student.save();
    await Device.updateOne({ deviceId }, { releasedAt: null, belongsTo: studentId });
    const policy = await PolicyGroup.findOne({
      isActive: true,
      isdeleted: false,
      $or: [{ batches: { $in: [student.batchId] } }, { isDefault: true }]
    }).sort({ isDefault: 1 });
    let policyPushed = false;
    let appliedPolicyName = null;
    let configSent = false;
    if (policy) {
      const saved = await setDevicePolicy(deviceId, policy.policyId, {
        studentId: student.studentId,
        commands: policy.commands,
        appliedBy: req.user.userId,
        applyStatus: 'PENDING'
      });
      policyPushed = await wsHandler.pushPolicyToDevice(deviceId, saved);
      appliedPolicyName = policy.name;
    }
    const configCommand = {
      commandId: uuidv4(),
      type: 'SET_APP_CONFIG',
      payload: {
        config: {
          student_name: student.name,
          student_id: student.enrollmentNumber,
          batch_id: student.batchId
        }
      }
    };
    configSent = await wsHandler.sendOrQueue(deviceId, configCommand);
    logger.info(`[Student] Device ${deviceId} assigned to student ${studentId} — ` + `policy: ${appliedPolicyName || 'none'} — ` + `commands ${policyPushed ? 'pushed' : 'pending (device offline)'} — ` + `config ${configSent ? 'sent' : 'queued'}`);
    await logActivity(deviceId, 'STUDENT_MAPPED', { studentId, policyName: appliedPolicyName }, studentId, 'system');
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Device assigned to student successfully',
      data: {
        studentId,
        deviceId,
        deviceAssignedAt: student.deviceAssignedAt,
        policy: policy
          ? {
              policyId: policy.policyId,
              name: policy.name,
              isDefault: policy.isDefault || false,
              commandCount: policy.commands.length,
              status: policyPushed ? 'PUSHED' : 'PENDING'
            }
          : null,
        configPushed: configSent
      }
    });
  } catch (err) {
    next(err);
  }
};

const toggleTabAccess = async (req, res, next) => {
  try {
    const { studentId, tabAccessEnabled } = req.body;
    const student = await Student.findOne({ studentId, isdeleted: false });
    if (!student) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Student not found'
      });
    }
    student.tabAccessEnabled = tabAccessEnabled;
    student.updatedBy = req.user.userId;
    await student.save();
    await logActivity(student.deviceId || 'no-device', tabAccessEnabled ? 'TAB_ACCESS_ENABLED' : 'TAB_ACCESS_DISABLED', { studentId }, studentId, 'system');
    const device = student.deviceId ? await Device.findOne({ deviceId: student.deviceId, isdeleted: false }) : null;
    if (device && !tabAccessEnabled && device.lockStatus !== 'HARD_LOCK') await hardLock(device, ACCESS_LOCK, 'Tablet access disabled');
    if (device && tabAccessEnabled && device.lockStatus === 'HARD_LOCK') await unlock(device);
    logger.info(`[Student] Tab access ${tabAccessEnabled ? 'enabled' : 'disabled'} for ${studentId}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: `Tab access ${tabAccessEnabled ? 'enabled' : 'disabled'} successfully`,
      data: {
        studentId,
        tabAccessEnabled,
        lockSent: !tabAccessEnabled && !!device
      }
    });
  } catch (err) {
    next(err);
  }
};

const unassignDevice = async (req, res, next) => {
  try {
    const { studentId } = req.body;
    const student = await Student.findOne({ studentId, isdeleted: false });
    if (!student) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Student not found'
      });
    }
    if (!student.deviceId) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'No device assigned to this student'
      });
    }
    const previousDeviceId = student.deviceId;
    // The tablet stays managed. Only the student's details are replaced, in the launcher and in its apps.
    const command = {
      commandId: uuidv4(),
      type: 'SET_APP_CONFIG',
      payload: { config: { student_name: 'Not assigned', enrollment_number: '-', student_id: '-' } }
    };
    const notified = await wsHandler.sendOrQueue(previousDeviceId, command);
    await DevicePolicy.updateMany({ deviceId: previousDeviceId, isdeleted: false }, { isdeleted: true });
    student.deviceId = null;
    student.deviceAssignedAt = null;
    student.updatedBy = req.user.userId;
    await student.save();
    await Device.updateOne({ deviceId: previousDeviceId }, { belongsTo: null });
    // That lock was about this student, not about the tablet
    const device = await Device.findOne({ deviceId: previousDeviceId, lockedBy: ACCESS_LOCK, isdeleted: false });
    if (device) await unlock(device);
    await logActivity(previousDeviceId, 'STUDENT_UNMAPPED', { studentId, reason: 'admin-unassign' }, studentId, 'system');
    logger.info(`[Student] Device ${previousDeviceId} unassigned from student ${studentId}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Device unassigned successfully',
      data: {
        studentId,
        previousDeviceId,
        deviceNotified: notified
      }
    });
  } catch (err) {
    next(err);
  }
};

const remapBatch = async (req, res, next) => {
  try {
    const { studentId, batchId } = req.body;
    const student = await Student.findOne({ studentId, isdeleted: false });
    if (!student) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Student not found'
      });
    }
    const targetBatch = await Batch.findOne({ batchId, isdeleted: false });
    if (!targetBatch) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Target batch not found'
      });
    }
    if (!targetBatch.isActive) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'Cannot remap student to an inactive batch'
      });
    }
    if (student.batchId === batchId) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'Student is already in this batch'
      });
    }
    const previousBatchId = student.batchId;
    // A student has a single batchId, so updating it moves them out of the previous batch atomically.
    student.batchId = batchId;
    student.updatedBy = req.user.userId;
    await student.save();

    let policyPushed = false;
    let appliedPolicyName = null;
    let appliedPolicy = null;
    let configSent = false;

    if (student.deviceId && (await Device.exists({ deviceId: student.deviceId, isdeleted: false }))) {
      appliedPolicy = await PolicyGroup.findOne({
        isActive: true,
        isdeleted: false,
        $or: [{ batches: { $in: [batchId] } }, { isDefault: true }]
      }).sort({ isDefault: 1 });

      if (appliedPolicy) {
        const saved = await setDevicePolicy(student.deviceId, appliedPolicy.policyId, {
          studentId: student.studentId,
          commands: appliedPolicy.commands,
          appliedBy: req.user.userId,
          applyStatus: 'PENDING'
        });
        policyPushed = await wsHandler.pushPolicyToDevice(student.deviceId, saved);
        appliedPolicyName = appliedPolicy.name;
      } else {
        await DevicePolicy.updateMany({ deviceId: student.deviceId, isdeleted: false }, { isdeleted: true });
      }

      const configCommand = {
        commandId: uuidv4(),
        type: 'SET_APP_CONFIG',
        payload: {
          config: {
            student_name: student.name,
            student_id: student.enrollmentNumber,
            batch_id: batchId
          }
        }
      };
      configSent = await wsHandler.sendOrQueue(student.deviceId, configCommand);
      await logActivity(student.deviceId, 'STUDENT_BATCH_REMAPPED', { studentId, previousBatchId, newBatchId: batchId, policyName: appliedPolicyName }, studentId, 'system');
    }

    logger.info(`[Student] Remapped student ${studentId} from batch ${previousBatchId} to ${batchId}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: `Student remapped to ${targetBatch.batchName}`,
      data: {
        studentId,
        previousBatchId,
        batchId,
        batchName: targetBatch.batchName,
        policy: appliedPolicy
          ? {
              policyId: appliedPolicy.policyId,
              name: appliedPolicy.name,
              isDefault: appliedPolicy.isDefault || false,
              commandCount: appliedPolicy.commands.length,
              status: policyPushed ? 'PUSHED' : 'PENDING'
            }
          : null,
        configPushed: configSent
      }
    });
  } catch (err) {
    next(err);
  }
};

export default {
  syncStudents,
  listStudents,
  viewStudent,
  assignDevice,
  toggleTabAccess,
  unassignDevice,
  remapBatch
};
