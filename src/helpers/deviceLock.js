import wsHandler from './wsHandler.js';
import { currentDevicePolicy } from './devicePolicy.js';

export const ACCESS_LOCK = 'student-access';

/** Blocks all apps until unlocked. Saved first, so an offline tablet is locked when it next connects. */
export const hardLock = async (device, lockedBy, reason = '') => {
  Object.assign(device, { lockStatus: 'HARD_LOCK', lockReason: reason, lockedAt: new Date(), lockedBy });
  await device.save();
  return wsHandler.sendHardLock(device.deviceId);
};

/** Unlocks, then sends the tablet's own policy again so it gets back exactly the apps it should have. */
export const unlock = async (device, reason = '') => {
  const wasHard = device.lockStatus === 'HARD_LOCK';
  Object.assign(device, { lockStatus: 'UNLOCKED', lockReason: reason, lockedAt: null, lockedBy: null });
  await device.save();
  const policy = wasHard ? await currentDevicePolicy(device.deviceId) : null;
  return policy ? wsHandler.pushPolicyToDevice(device.deviceId, policy) : false;
};
