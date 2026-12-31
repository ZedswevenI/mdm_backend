import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const ACTIVITY_TYPES = [
  'DEVICE_CONNECTED',
  'DEVICE_DISCONNECTED',
  'DEVICE_REGISTERED',
  'DEVICE_VERIFIED',
  'DEVICE_DELETED',
  'COMMAND_RESULT',
  'SCREENSHOT_CAPTURED',
  'LOCATION_UPDATED',
  'POLICY_APPLIED',
  'POLICY_FETCHED',
  'STUDENT_MAPPED',
  'STUDENT_UNMAPPED',
  'STUDENT_BATCH_REMAPPED',
  'TAB_ACCESS_ENABLED',
  'TAB_ACCESS_DISABLED',
  'STUDENT_VERIFY_ATTEMPT',
  'APP_OPENED',
  'APP_CLOSED',
  'APP_BLOCKED',
  'UNKNOWN_APP_INSTALL_ATTEMPT',
  'SCREEN_ON',
  'SCREEN_OFF',
  'SCREEN_UNLOCKED',
  'POLICY_VIOLATION',
  'USB_CONNECT_ATTEMPT',
  'BATTERY_LOW',
  'BATTERY_CRITICAL',
  'DEVICE_CHARGING',
  'STORAGE_LOW',
  'WIFI_CONNECTED',
  'WIFI_DISCONNECTED',
  'UNKNOWN_WIFI_ATTEMPT',
  'MDM_TAMPER_ATTEMPT',
  'ADMIN_RIGHTS_REVOKE_ATTEMPT',
  'GEOFENCE_EXIT',
  'DEVICE_LOCKED',
  'DEVICE_UNLOCKED',
  'CLEAR_DOWNLOADS',
  'EXAM_READY',
  'EXAM_REFUSED',
  'EXAM_STARTED',
  'EXAM_INTERRUPTED',
  'EXAM_COMPLETED',
  'POLICY_REPAIRED',
  'POLICY_REJECTED',
  'COMMAND_REJECTED',
  'INSTALL_FAILED',
  'MAINTENANCE_STARTED',
  'MAINTENANCE_ENDED',
  'RECOVERY_CODE_CREATED',
  'RECOVERY_CODE_REFUSED',
  'SIGN_IN_PAGE_ALLOWED',
  'APP_DATA_CLEARED',
  'STUDENT_PIN_SET',
  'STUDENT_PIN_BLOCKED',
  'CALL_REJECTED',
  'STUDENT_PIN_RESET',
  'APP_CRASHED'
];

const deviceActivityLogSchema = new mongoose.Schema(
  {
    logId: { type: String, required: true, default: uuid, trim: true },
    deviceId: { type: String, required: true, trim: true },
    studentId: { type: String, default: null, trim: true },
    activityType: { type: String, required: true, enum: ACTIVITY_TYPES, trim: true },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    source: { type: String, enum: ['system', 'mobile', 'external', 'websocket'], default: 'system' }
  },
  { timestamps: true }
);

deviceActivityLogSchema.index({ deviceId: 1, createdAt: -1 });
deviceActivityLogSchema.index({ activityType: 1, createdAt: -1 });
deviceActivityLogSchema.index({ deviceId: 1, activityType: 1, createdAt: -1 });
deviceActivityLogSchema.index({ studentId: 1, createdAt: -1 });
deviceActivityLogSchema.index({ createdAt: -1 });

export const ACTIVITY_TYPES_LIST = ACTIVITY_TYPES;
const DeviceActivityLog = mongoose.model('deviceactivitylog', deviceActivityLogSchema);
export default DeviceActivityLog;
