import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import validate from '../middlewares/validation.js';
import validatetoken from '../middlewares/auth.js';
import authorise from '../middlewares/authorise.js';
import { deviceAuth } from './auth.js';
import * as device from './device.controller.js';
import * as staff from './staff.controller.js';
import * as overview from './overview.controller.js';
import * as schema from './schemas.js';

// Counts refused requests only: a whole school can share one address
const limit = (max, more = {}) => rateLimit({ ...more, windowMs: 15 * 60 * 1000, limit: max, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { success: false, code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } });

// Per tablet: otherwise one phone on the school's Wi-Fi could use up the attempts of every tablet
const perTablet = (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.deviceId).slice(0, 100)}`;

export const deviceRoutes = Router();
deviceRoutes.post('/enroll', limit(300), validate(schema.enrollSchema), device.enroll);
deviceRoutes.post('/nonce', validate(schema.nonceSchema), device.nonce);
deviceRoutes.post('/token', limit(60, { keyGenerator: perTablet }), validate(schema.tokenSchema), device.token);
deviceRoutes.get('/policy', deviceAuth, device.policy);
deviceRoutes.post('/report', deviceAuth, validate(schema.reportSchema), device.report);
deviceRoutes.get('/commands', deviceAuth, device.commands);
deviceRoutes.post('/events', deviceAuth, validate(schema.eventsSchema), device.events);
// Every request counts here, because each one can reveal a name
deviceRoutes.post('/student', deviceAuth, limit(20, { keyGenerator: (req) => req.device.deviceId, skipSuccessfulRequests: false }), validate(schema.studentSchema), device.claimStudent);

const admin = [validatetoken, authorise('super_admin', 'admin')];
export const staffRoutes = Router();
staffRoutes.post('/enrollment/create', ...admin, validate(schema.tokenCreateSchema), staff.createToken);
staffRoutes.post('/enrollment/revoke-all', ...admin, staff.revokeTokens);
staffRoutes.post('/recovery-code', ...admin, validate(schema.recoverySchema), staff.createRecoveryCode);
staffRoutes.post('/exams/create', ...admin, validate(schema.examSchema), staff.createExam);
staffRoutes.post('/exams/list', validatetoken, staff.listExams);
staffRoutes.post('/exams/cancel', ...admin, validate(schema.examIdSchema), staff.cancelExam);
staffRoutes.post('/overview', validatetoken, overview.overview);
staffRoutes.post('/exams/monitor', validatetoken, validate(schema.monitorSchema), overview.examMonitor);
staffRoutes.post('/violations', validatetoken, validate(schema.violationsSchema), overview.violations);
staffRoutes.post('/classes/action', ...admin, validate(schema.classActionSchema), overview.classAction);
staffRoutes.post('/apps/refresh', ...admin, validate(schema.refreshAppSchema), staff.refreshApp);
staffRoutes.post('/apps/options', ...admin, validate(schema.appOptionsSchema), staff.setAppOptions);
staffRoutes.post('/apps/check', ...admin, validate(schema.checkAppSchema), staff.checkApp);
