import DevicePolicy from '../models/DevicePolicy.js';
import PolicyGroup from '../models/PolicyGroup.js';

/** Records the one policy a tablet should have. Earlier policies are retired so they cannot return. */
export const setDevicePolicy = async (deviceId, policyGroupId, values) => {
  await DevicePolicy.updateMany({ deviceId, policyGroupId: { $ne: policyGroupId }, isdeleted: false }, { isdeleted: true });
  return DevicePolicy.findOneAndUpdate({ deviceId, policyGroupId, isdeleted: false }, { ...values, lastAppliedAt: new Date() }, { upsert: true, returnDocument: 'after' });
};

/** The tablet's current policy, or the default one if it has none. */
export const currentDevicePolicy = async (deviceId) => {
  const current = await DevicePolicy.findOne({ deviceId, isdeleted: false }).sort({ lastAppliedAt: -1 });
  if (current) return current;
  const fallback = await PolicyGroup.findOne({ isDefault: true, isActive: true, isdeleted: false });
  return fallback && setDevicePolicy(deviceId, fallback.policyId, { commands: fallback.commands, applyStatus: 'PENDING' });
};
