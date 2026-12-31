import StaffLog from '../models/StaffLog.js';
import logger from '../helpers/logger.js';

/** Every request that changes something or reveals a code. Requests that only read are not recorded. */
export const ACTIONS = {
  '/auth/login': 'LOGIN',
  '/auth/change-password': 'PASSWORD_CHANGED',
  '/auth/mfa/enable': 'LOGIN_CODE_ON',
  '/auth/mfa/disable': 'LOGIN_CODE_OFF',
  '/users/create': 'USER_CREATED',
  '/users/update': 'USER_CHANGED',
  '/users/toggle': 'USER_ACCESS_CHANGED',
  '/users/reset-mfa': 'LOGIN_CODE_RESET',
  '/commands/send': 'COMMAND_SENT',
  '/commands/broadcast': 'COMMAND_SENT_TO_MANY',
  '/devices/delete': 'TABLET_DELETED',
  '/students/sync': 'STUDENTS_SYNCED',
  '/students/assign-device': 'TABLET_ASSIGNED',
  '/students/unassign-device': 'TABLET_TAKEN_BACK',
  '/students/toggle-access': 'TABLET_ACCESS_CHANGED',
  '/students/remap-batch': 'STUDENT_BATCH_REMAPPED',
  '/policy/create': 'POLICY_CREATED',
  '/policy/update': 'POLICY_CHANGED',
  '/policy/assign-batch': 'POLICY_ASSIGNED',
  '/policy/apply': 'POLICY_APPLIED',
  '/policy/duplicate': 'POLICY_COPIED',
  '/apps/create': 'APP_ADDED',
  '/apps/update': 'APP_CHANGED',
  '/apps/delete': 'APP_REMOVED',
  '/wallpaper/upload': 'WALLPAPER_UPLOADED',
  '/wallpaper/delete': 'WALLPAPER_DELETED',
  '/v2/enrollment/create': 'ENROLMENT_CODE_CREATED',
  '/v2/enrollment/revoke-all': 'ENROLMENT_CODES_WITHDRAWN',
  '/v2/recovery-code': 'STAFF_CODE_CREATED',
  '/v2/exams/create': 'EXAM_CREATED',
  '/v2/exams/cancel': 'EXAM_CANCELLED',
  '/v2/classes/action': 'CLASS_ACTION',
  '/v2/apps/refresh': 'APP_DATA_REFRESHED',
  '/v2/apps/options': 'APP_OPTIONS_CHANGED',
  '/v2/apps/check': 'APP_CHECKED'
};

// Only these are kept. Passwords, codes and command contents never reach the log
const KEPT = [
  'deviceId', 'studentId', 'policyId', 'batchId', 'action', 'userId', 'appId', 'examId', 'type', 'purpose', 'reason', 'name', 'title', 'full_name', 'email', 'role',
  'isActive', 'tabAccessEnabled', 'appName', 'packageName', 'filename', 'maxUses', 'hours', 'allTablets', 'clearOnUpdate', 'examApp', 'confirmLargeChange', 'batches', 'deviceIds'
];
const details = (body) => {
  const kept = {};
  for (const name of KEPT) {
    const value = body?.[name];
    if (typeof value === 'string') kept[name] = value.slice(0, 200);
    else if (typeof value === 'boolean' || typeof value === 'number') kept[name] = value;
    else if (Array.isArray(value)) kept[name] = value.length;
  }
  if (typeof body?.payload?.packageName === 'string') kept.packageName = body.payload.packageName.slice(0, 200);
  return kept;
};

const staffLog = (req, res, next) => {
  const action = ACTIONS[req.path.replace(/\/+$/, '').toLowerCase()];
  if (!action || req.method !== 'POST') return next();
  res.on('finish', () => {
    // req.user is only there after a valid session, or a login that named an existing account
    const user = req.user;
    if (!user || res.statusCode === 422 || res.locals.unfinished) return;
    const result = res.statusCode < 400 ? 'done' : res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 429 ? 'refused' : 'failed';
    StaffLog.create({ userId: user.userId, name: user.full_name, role: user.role, action, details: action === 'LOGIN' ? res.locals.loginDetails ?? {} : details(req.body), result, ip: req.ip }).catch((err) =>
      logger.error(`[StaffLog] ${action} by ${user.userId} not recorded: ${err.message}`)
    );
  });
  next();
};

export default staffLog;
