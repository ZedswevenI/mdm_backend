import PolicyGroup from '../models/PolicyGroup.js';
import DevicePolicy from '../models/DevicePolicy.js';
import Student from '../models/Student.js';
import Batch from '../models/Batch.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import wsHandler from '../helpers/wsHandler.js';
import logActivity from '../helpers/activityLogger.js';
import { setDevicePolicy } from '../helpers/devicePolicy.js';

const pushToDevice = async (deviceId, studentId, policyId, policyName, commands, appliedBy) => {
  const saved = await setDevicePolicy(deviceId, policyId, { studentId, commands, appliedBy, applyStatus: 'PENDING' });
  const sent = await wsHandler.pushPolicyToDevice(deviceId, saved);
  await logActivity(deviceId, 'POLICY_APPLIED', { policyId, policyName, status: sent ? 'SENT' : 'PENDING' }, studentId, 'system');
  return sent;
};

const createPolicy = async (req, res, next) => {
  try {
    const { name, description, commands, batches = [] } = req.body;
    const invalidCmds = commands.filter((c) => !constants.POLICY_COMMANDS.includes(c.type));
    if (invalidCmds.length) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: constants.MESSAGES.POLICY_COMMAND_NOT_ALLOWED
      });
    }
    const policy = await PolicyGroup.create({
      name,
      description,
      commands,
      batches,
      createdBy: req.user.userId
    });
    logger.info(`[Policy] Created: ${name}`);
    return res.status(constants.HTTP.CREATED).json({
      success: true,
      message: 'Policy group created successfully',
      data: policy
    });
  } catch (err) {
    next(err);
  }
};

const listPolicies = async (req, res, next) => {
  try {
    const { isActive } = req.body;
    const filter = { isdeleted: false };
    if (isActive !== undefined) filter.isActive = isActive;
    const policies = await PolicyGroup.find(filter).sort({ createdAt: -1 });
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { total: policies.length, policies }
    });
  } catch (err) {
    next(err);
  }
};

const viewPolicy = async (req, res, next) => {
  try {
    const { policyId } = req.body;
    const policy = await PolicyGroup.findOne({ policyId, isdeleted: false });
    if (!policy) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    const batches = await Batch.find({
      batchId: { $in: policy.batches },
      isdeleted: false
    });
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { policy, batches }
    });
  } catch (err) {
    next(err);
  }
};

const updatePolicy = async (req, res, next) => {
  try {
    const { policyId, name, description, commands, isActive, batches } = req.body;
    const policy = await PolicyGroup.findOne({ policyId, isdeleted: false });
    if (!policy) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    if (commands) {
      const given = new Set(commands.map((c) => c.type));
      policy.commands.filter((c) => constants.KEEP_ON_EDIT.includes(c.type) && !given.has(c.type) && !given.has(c.type.replace(/^(BLOCK|ALLOW|ENABLE|DISABLE)/, (w) => ({ BLOCK: 'ALLOW', ALLOW: 'BLOCK', ENABLE: 'DISABLE', DISABLE: 'ENABLE' })[w]))).forEach((c) => commands.push({ type: c.type, payload: c.payload }));
      const invalidCmds = commands.filter((c) => !constants.POLICY_COMMANDS.includes(c.type));
      if (invalidCmds.length) {
        return res.status(constants.HTTP.BAD_REQUEST).json({
          success: false,
          message: constants.MESSAGES.POLICY_COMMAND_NOT_ALLOWED
        });
      }
      policy.commands = commands;
    }
    const changed = !!commands && policy.isModified('commands');
    if (name !== undefined) policy.name = name;
    if (description !== undefined) policy.description = description;
    if (isActive !== undefined) policy.isActive = isActive;
    if (batches !== undefined) policy.batches = batches;
    policy.updatedBy = req.user.userId;
    await policy.save();
    // Renaming, mapping or deactivating a policy changes nothing on the tablets
    const devicePolicies = changed && policy.isActive ? await DevicePolicy.find({ policyGroupId: policyId, isdeleted: false }).select('deviceId studentId') : [];
    const pushResults = await Promise.allSettled(devicePolicies.map((dp) => pushToDevice(dp.deviceId, dp.studentId, policyId, policy.name, policy.commands, req.user.userId)));
    const sent = pushResults.filter((r) => r.status === 'fulfilled' && r.value).length;
    const offline = pushResults.filter((r) => r.status === 'fulfilled' && !r.value).length;
    const errors = pushResults.filter((r) => r.status === 'rejected').length;
    logger.info(`[Policy] Updated ${policyId} — pushed to ${devicePolicies.length} devices: sent=${sent} offline=${offline} errors=${errors}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Policy group updated successfully',
      data: {
        policy,
        push: { total: devicePolicies.length, sent, offline, errors }
      }
    });
  } catch (err) {
    next(err);
  }
};

const assignBatch = async (req, res, next) => {
  try {
    const { policyId, batches } = req.body;
    const policy = await PolicyGroup.findOne({ policyId, isdeleted: false });
    if (!policy) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }

    const validBatches = await Batch.find({
      batchId: { $in: batches },
      isdeleted: false
    });

    if (validBatches.length !== batches.length) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'One or more batch IDs are invalid'
      });
    }

    policy.batches = batches;
    policy.updatedBy = req.user.userId;
    await policy.save();

    logger.info(`[Policy] Batches assigned to ${policyId}: ${batches.join(', ')}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Batches assigned to policy successfully',
      data: { policyId, batches }
    });
  } catch (err) {
    next(err);
  }
};

const applyPolicy = async (req, res, next) => {
  try {
    const { policyId } = req.body;
    const appliedBy = req.user.userId;
    const policy = await PolicyGroup.findOne({
      policyId,
      isActive: true,
      isdeleted: false
    });
    if (!policy) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Policy group not found or inactive'
      });
    }
    if (!policy.batches.length) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'No batches assigned to this policy'
      });
    }
    const students = await Student.find({
      batchId: { $in: policy.batches },
      isActive: true,
      isdeleted: false
    }).select('studentId enrollmentNumber name deviceId');
    await DevicePolicy.updateMany({ policyGroupId: policyId, isdeleted: false }, { commands: policy.commands });
    const withDevice = students.filter((s) => s.deviceId);
    const withoutDevice = students.filter((s) => !s.deviceId);
    const pushResults = await Promise.allSettled(withDevice.map((student) => pushToDevice(student.deviceId, student.studentId, policyId, policy.name, policy.commands, appliedBy)));
    const results = {
      total: students.length,
      sent: 0,
      offline: 0,
      noDevice: withoutDevice.length,
      errors: 0,
      deviceDetails: []
    };
    withDevice.forEach((student, i) => {
      const r = pushResults[i];
      if (r.status === 'rejected') {
        results.errors++;
        logger.error(`[Policy] Push error for device ${student.deviceId}: ${r.reason?.message}`);
        results.deviceDetails.push({
          studentId: student.studentId,
          enrollmentNumber: student.enrollmentNumber,
          name: student.name,
          deviceId: student.deviceId,
          status: 'ERROR'
        });
      } else {
        const sent = r.value;
        if (sent) results.sent++;
        else results.offline++;
        results.deviceDetails.push({
          studentId: student.studentId,
          enrollmentNumber: student.enrollmentNumber,
          name: student.name,
          deviceId: student.deviceId,
          status: sent ? 'SENT' : 'DEVICE_OFFLINE'
        });
      }
    });
    withoutDevice.forEach((student) => {
      results.deviceDetails.push({
        studentId: student.studentId,
        enrollmentNumber: student.enrollmentNumber,
        name: student.name,
        status: 'NO_DEVICE'
      });
    });
    await PolicyGroup.findOneAndUpdate({ policyId }, { lastAppliedAt: new Date() });
    logger.info(`[Policy] Applied ${policyId} — ` + `sent:${results.sent} offline:${results.offline} ` + `noDevice:${results.noDevice} errors:${results.errors}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Policy applied',
      data: results
    });
  } catch (err) {
    next(err);
  }
};

const duplicatePolicy = async (req, res, next) => {
  try {
    const { policyId } = req.body;
    const source = await PolicyGroup.findOne({ policyId, isdeleted: false });
    if (!source) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    const duplicate = await PolicyGroup.create({
      name: `Copy of ${source.name}`,
      description: source.description,
      commands: [...source.commands],
      batches: [],
      isDefault: false,
      isActive: true,
      createdBy: req.user.userId
    });
    logger.info(`[Policy] Duplicated: ${policyId} → ${duplicate.policyId}`);
    return res.status(constants.HTTP.CREATED).json({
      success: true,
      message: 'Policy duplicated successfully',
      data: duplicate
    });
  } catch (err) {
    next(err);
  }
};

const getUnmappedBatches = async (req, res, next) => {
  try {
    const { policyId } = req.body;
    const activePolicies = await PolicyGroup.find({
      isActive: true,
      isdeleted: false,
      ...(policyId ? { policyId: { $ne: policyId } } : {})
    }).select('batches');
    const mappedBatchIds = new Set(activePolicies.flatMap((p) => p.batches));
    const unmappedBatches = await Batch.find({
      isActive: true,
      isdeleted: false,
      batchId: { $nin: Array.from(mappedBatchIds) }
    }).sort({ batchName: 1 });

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        total: unmappedBatches.length,
        batches: unmappedBatches
      }
    });
  } catch (err) {
    next(err);
  }
};

export default {
  createPolicy,
  listPolicies,
  viewPolicy,
  updatePolicy,
  assignBatch,
  applyPolicy,
  duplicatePolicy,
  getUnmappedBatches
};
