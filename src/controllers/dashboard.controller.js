import Device from '../models/Device.js';
import Student from '../models/Student.js';
import PolicyGroup from '../models/PolicyGroup.js';
import DevicePolicy from '../models/DevicePolicy.js';
import CommandLog from '../models/CommandLog.js';
import wsHandler from '../helpers/wsHandler.js';
import constants from '../helpers/constants.js';

const getStats = async (req, res, next) => {
  try {
    const connectedIds = wsHandler.getConnectedDevices();

    // Device stats
    const totalDevices = await Device.countDocuments({ isdeleted: false });
    const onlineDevices = connectedIds.length;
    const offlineDevices = totalDevices - onlineDevices;

    // Student stats
    const totalStudents = await Student.countDocuments({ isdeleted: false });
    const activeStudents = await Student.countDocuments({ isActive: true, isdeleted: false });
    const mappedStudents = await Student.countDocuments({ deviceId: { $ne: null }, isdeleted: false });
    const accessEnabled = await Student.countDocuments({ tabAccessEnabled: true, isdeleted: false });

    // Policy stats
    const totalPolicies = await PolicyGroup.countDocuments({ isdeleted: false });
    const activePolicies = await PolicyGroup.countDocuments({ isActive: true, isdeleted: false });

    // DevicePolicy stats
    const appliedPolicies = await DevicePolicy.countDocuments({ applyStatus: 'APPLIED', isdeleted: false });
    const pendingPolicies = await DevicePolicy.countDocuments({ applyStatus: 'PENDING', isdeleted: false });

    // Recent command stats — last 24 hours
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentCommands = await CommandLog.countDocuments({ sentAt: { $gte: since } });
    const failedCommands = await CommandLog.countDocuments({ status: 'FAILURE', sentAt: { $gte: since } });
    const offlineCommands = await CommandLog.countDocuments({ status: 'DEVICE_OFFLINE', sentAt: { $gte: since } });

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        devices: {
          total: totalDevices,
          online: onlineDevices,
          offline: offlineDevices
        },
        students: {
          total: totalStudents,
          active: activeStudents,
          mappedToDevice: mappedStudents,
          tabAccessEnabled: accessEnabled
        },
        policies: {
          total: totalPolicies,
          active: activePolicies,
          appliedToDevices: appliedPolicies,
          pendingOnDevices: pendingPolicies
        },
        commands: {
          last24Hours: recentCommands,
          failed: failedCommands,
          deviceOffline: offlineCommands
        }
      }
    });
  } catch (err) {
    next(err);
  }
};

export default { getStats };
