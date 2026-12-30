import Device from '../models/Device.js';
import Student from '../models/Student.js';
import Batch from '../models/Batch.js';
import CommandLog from '../models/CommandLog.js';
import DevicePolicy from '../models/DevicePolicy.js';
import PolicyGroup from '../models/PolicyGroup.js';
import DeviceActivityLog from '../models/DeviceAcitivity.model.js';
import wsHandler from '../helpers/wsHandler.js';
import constants from '../helpers/constants.js';

const INDIA_MS = 5.5 * 3600000;
const DAY_MS = 86400000;
/** Midnight in India, some days ago. The server's own clock may run in another time zone. */
const indianMidnight = (daysAgo = 0) => new Date(Math.floor((Date.now() + INDIA_MS) / DAY_MS) * DAY_MS - INDIA_MS - daysAgo * DAY_MS);

// ── Helpers ───────────────────────────────────────────────────────────────────
const buildDateFilter = (from, to) => {
  const filter = {};
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = new Date(from);
    if (to) filter.createdAt.$lte = new Date(to);
  }
  return filter;
};

// ── POST /api/web/analytics/device ───────────────────────────────────────────
const deviceAnalytics = async (req, res, next) => {
  try {
    const { deviceId, from, to } = req.body;
    const dateFilter = buildDateFilter(from, to);

    const device = await Device.findOne({ deviceId, isdeleted: false });
    if (!device) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Device not found'
      });
    }

    // Student mapped to device
    const student = await Student.findOne({ deviceId, isdeleted: false });

    // Current device policy
    const devicePolicy = await DevicePolicy.findOne({ deviceId, isdeleted: false }).sort({ lastAppliedAt: -1 });

    // Activity counts by type
    const activityCounts = await DeviceActivityLog.aggregate([{ $match: { deviceId, ...dateFilter } }, { $group: { _id: '$activityType', count: { $sum: 1 } } }, { $sort: { count: -1 } }]);

    // Command stats
    const commandStats = await CommandLog.aggregate([{ $match: { deviceId, ...dateFilter } }, { $group: { _id: '$status', count: { $sum: 1 } } }]);

    // Most used apps
    const appUsage = await DeviceActivityLog.aggregate([{ $match: { deviceId, activityType: 'APP_OPENED', ...dateFilter } }, { $group: { _id: '$meta.packageName', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }]);

    // Connection history — last 10 connect/disconnect events
    const connectionHistory = await DeviceActivityLog.find({
      deviceId,
      activityType: { $in: ['DEVICE_CONNECTED', 'DEVICE_DISCONNECTED'] },
      ...dateFilter
    })
      .sort({ createdAt: -1 })
      .limit(10);

    // Security events
    const securityEvents = await DeviceActivityLog.find({
      deviceId,
      activityType: {
        $in: ['MDM_TAMPER_ATTEMPT', 'ADMIN_RIGHTS_REVOKE_ATTEMPT', 'POLICY_VIOLATION', 'USB_CONNECT_ATTEMPT', 'UNKNOWN_WIFI_ATTEMPT', 'UNKNOWN_APP_INSTALL_ATTEMPT', 'GEOFENCE_EXIT']
      },
      ...dateFilter
    })
      .sort({ createdAt: -1 })
      .limit(20);

    // Battery trend
    const batteryEvents = await DeviceActivityLog.find({
      deviceId,
      activityType: { $in: ['BATTERY_LOW', 'BATTERY_CRITICAL', 'DEVICE_CHARGING'] },
      ...dateFilter
    })
      .sort({ createdAt: -1 })
      .limit(20);

    const connectedIds = wsHandler.getConnectedDevices();

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        device: {
          ...device.toObject(),
          isOnline: connectedIds.includes(deviceId)
        },
        student: student || null,
        policy: devicePolicy || null,
        activityCounts,
        commandStats,
        appUsage,
        connectionHistory,
        securityEvents,
        batteryEvents
      }
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/web/analytics/system ───────────────────────────────────────────
// The history has millions of entries. Without a period only the last week is counted, and everybody who opens the dashboard within a
// minute gets the same answer
const KEEP_MS = 60000;
const kept = new Map();

const systemAnalytics = async (req, res, next) => {
  try {
    const { from, to } = req.body;
    const key = `${from ?? ''}|${to ?? ''}`;
    for (const [k, v] of kept) if (Date.now() - v.at > KEEP_MS) kept.delete(k);
    if (kept.has(key)) return res.status(constants.HTTP.OK).json(kept.get(key).answer);
    const dateFilter = from || to ? buildDateFilter(from, to) : { createdAt: { $gte: indianMidnight(6) } };
    const connectedIds = wsHandler.getConnectedDevices();

    // Device stats
    // Tablets that a student has or that are online. The rest are mostly old entries of tablets that were set up again
    const owned = await Student.distinct('deviceId', { deviceId: { $ne: null }, isdeleted: false });
    const inUse = { isdeleted: false, deviceId: { $in: [...new Set([...owned, ...connectedIds])] } };
    const allDeviceIds = await Device.distinct('deviceId', inUse);
    const totalDevices = allDeviceIds.length;
    const onlineDevices = connectedIds.length;
    const offlineDevices = totalDevices - onlineDevices;

    // Locked devices
    const lockedDevices = await Device.countDocuments({ ...inUse, lockStatus: { $in: ['SOFT_LOCK', 'HARD_LOCK'] } });

    // Student stats
    const totalStudents = await Student.countDocuments({ isdeleted: false });
    const activeStudents = await Student.countDocuments({ isActive: true, isdeleted: false });
    const mappedStudents = await Student.countDocuments({ deviceId: { $ne: null }, isdeleted: false });
    const accessEnabled = await Student.countDocuments({ tabAccessEnabled: true, isdeleted: false });

    // Policy stats
    const totalPolicies = await PolicyGroup.countDocuments({ isdeleted: false });
    const appliedPolicies = await DevicePolicy.countDocuments({ applyStatus: 'APPLIED', isdeleted: false, deviceId: { $in: allDeviceIds } });
    const pendingPolicies = await DevicePolicy.countDocuments({ applyStatus: 'PENDING', isdeleted: false, deviceId: { $in: allDeviceIds } });

    // Command stats in date range
    const commandStats = await CommandLog.aggregate([{ $match: { ...dateFilter } }, { $group: { _id: '$status', count: { $sum: 1 } } }]);

    // Most sent commands
    const topCommands = await CommandLog.aggregate([{ $match: { ...dateFilter } }, { $group: { _id: '$type', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }]);

    // Most active devices
    const mostActiveDevices = await DeviceActivityLog.aggregate([{ $match: { ...dateFilter } }, { $group: { _id: '$deviceId', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }]);

    // Activity type breakdown
    const activityBreakdown = await DeviceActivityLog.aggregate([{ $match: { ...dateFilter } }, { $group: { _id: '$activityType', count: { $sum: 1 } } }, { $sort: { count: -1 } }]);

    // Security events count
    const securityEventCount = await DeviceActivityLog.countDocuments({
      activityType: { $in: constants.VIOLATIONS },
      ...dateFilter
    });

    // Devices never connected (no activity log at all)
    const activeDeviceIds = new Set(await DeviceActivityLog.distinct('deviceId', { deviceId: { $in: allDeviceIds } }));
    const neverConnected = allDeviceIds.filter((id) => !activeDeviceIds.has(id));

    // Connections today
    const connectionsToday = await DeviceActivityLog.countDocuments({
      activityType: 'DEVICE_CONNECTED',
      createdAt: { $gte: indianMidnight() }
    });

    const answer = {
      success: true,
      data: {
        devices: {
          total: totalDevices,
          online: onlineDevices,
          offline: offlineDevices,
          locked: lockedDevices,
          neverConnected: neverConnected.length,
          connectionsToday
        },
        students: {
          total: totalStudents,
          active: activeStudents,
          mappedToDevice: mappedStudents,
          tabAccessEnabled: accessEnabled
        },
        policies: {
          total: totalPolicies,
          appliedToDevices: appliedPolicies,
          pendingOnDevices: pendingPolicies
        },
        commands: {
          stats: commandStats,
          topCommands
        },
        activity: {
          mostActiveDevices,
          breakdown: activityBreakdown,
          securityEvents: securityEventCount
        }
      }
    };
    kept.set(key, { at: Date.now(), answer });
    return res.status(constants.HTTP.OK).json(answer);
  } catch (err) {
    next(err);
  }
};

// ── POST /api/web/analytics/batch ─────────────────────────────────────────────
const batchAnalytics = async (req, res, next) => {
  try {
    const { batchId, from, to } = req.body;
    const dateFilter = buildDateFilter(from, to);
    const connectedIds = wsHandler.getConnectedDevices();

    const batch = await Batch.findOne({ batchId, isdeleted: false });
    if (!batch) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Batch not found'
      });
    }

    // Students in batch
    const students = await Student.find({ batchId, isdeleted: false });
    const totalStudents = students.length;
    const activeStudents = students.filter((s) => s.isActive).length;
    const mappedStudents = students.filter((s) => s.deviceId).length;
    const accessEnabled = students.filter((s) => s.tabAccessEnabled).length;

    // Device IDs in this batch
    const deviceIds = students.filter((s) => s.deviceId).map((s) => s.deviceId);
    const onlineCount = deviceIds.filter((id) => connectedIds.includes(id)).length;
    const offlineCount = deviceIds.length - onlineCount;

    // Policy assigned to this batch
    const policy = await PolicyGroup.findOne({
      batches: { $in: [batchId] },
      isActive: true,
      isdeleted: false
    });

    // DevicePolicy status breakdown for this batch
    const policyStatusBreakdown = await DevicePolicy.aggregate([{ $match: { deviceId: { $in: deviceIds }, isdeleted: false } }, { $group: { _id: '$applyStatus', count: { $sum: 1 } } }]);

    // Activity breakdown for devices in this batch
    const activityBreakdown = await DeviceActivityLog.aggregate([{ $match: { deviceId: { $in: deviceIds }, ...dateFilter } }, { $group: { _id: '$activityType', count: { $sum: 1 } } }, { $sort: { count: -1 } }]);

    // Security events for this batch
    const securityEvents = await DeviceActivityLog.find({
      deviceId: { $in: deviceIds },
      activityType: {
        $in: ['MDM_TAMPER_ATTEMPT', 'ADMIN_RIGHTS_REVOKE_ATTEMPT', 'POLICY_VIOLATION', 'USB_CONNECT_ATTEMPT', 'GEOFENCE_EXIT']
      },
      ...dateFilter
    })
      .sort({ createdAt: -1 })
      .limit(20);

    // Per-student summary
    const studentSummary = await Promise.all(
      students.map(async (s) => {
        const activityCount = s.deviceId ? await DeviceActivityLog.countDocuments({ deviceId: s.deviceId, ...dateFilter }) : 0;
        return {
          studentId: s.studentId,
          name: s.name,
          enrollmentNumber: s.enrollmentNumber,
          deviceId: s.deviceId || null,
          isOnline: s.deviceId ? connectedIds.includes(s.deviceId) : false,
          tabAccessEnabled: s.tabAccessEnabled,
          activityCount
        };
      })
    );

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        batch,
        students: {
          total: totalStudents,
          active: activeStudents,
          mappedToDevice: mappedStudents,
          tabAccessEnabled: accessEnabled
        },
        devices: {
          total: deviceIds.length,
          online: onlineCount,
          offline: offlineCount
        },
        policy: policy || null,
        policyStatusBreakdown,
        activityBreakdown,
        securityEvents,
        studentSummary
      }
    });
  } catch (err) {
    next(err);
  }
};

export default {
  deviceAnalytics,
  systemAnalytics,
  batchAnalytics
};
