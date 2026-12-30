import { ACTIVITY_TYPES_LIST } from '../models/DeviceAcitivity.model.js';

const text = (max, min = 1) => ({ type: 'string', minLength: min, maxLength: max });
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, required, properties });
const pkg = { type: 'string', maxLength: 255, pattern: '^[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+$' };
const list = (items, maxItems, minItems = 0) => ({ type: 'array', items, maxItems, minItems, uniqueItems: true });
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const flag = { type: 'boolean' };

export const enrollSchema = object({
  token: text(40, 8), publicKey: text(300), signature: text(300), agentVersion: text(40),
  hardware: object({ deviceName: text(100), manufacturer: text(100), model: text(100), androidVersion: text(20), sdkVersion: text(10), serialNumber: text(100, 0) }, ['manufacturer', 'model', 'androidVersion', 'sdkVersion'])
});
export const studentSchema = object({ enrollmentNumber: text(60), confirm: flag }, ['enrollmentNumber']);
export const nonceSchema = object({ deviceId: text(100) });
export const tokenSchema = object({ deviceId: text(100), nonce: text(100), signature: text(300) });
export const reportSchema = object(
  {
    version: int(0, 1e9), status: { enum: ['APPLIED', 'PARTIAL', 'FAILED'] }, mode: { enum: ['CLASSROOM', 'AFTER_HOURS', 'EXAM_READY', 'EXAM', 'LOCKED', 'MAINTENANCE', 'UNASSIGNED'] },
    controls: { type: 'array', maxItems: 100, items: object({ key: text(60), status: { enum: ['APPLIED', 'FAILED', 'UNSUPPORTED'] }, reason: text(200, 0) }, ['key', 'status']) },
    exam: { type: ['object', 'null'], additionalProperties: false, required: ['id', 'state'], properties: { id: text(100), state: text(30) } },
    batteryLevel: int(0, 100), mdmVersion: text(40), androidVersion: text(20), serialNumber: text(100, 0)
  },
  ['version', 'status', 'mode', 'controls']
);
export const eventsSchema = object({ events: { type: 'array', minItems: 1, maxItems: 100, items: object({ type: { enum: ACTIVITY_TYPES_LIST }, at: int(0, 1e14), data: { type: 'object', maxProperties: 10 } }, ['type', 'at']) } });
export const tokenCreateSchema = object({ label: text(100, 0), maxUses: int(1, 500), hours: int(1, 168), deviceId: text(100) }, []);
export const recoverySchema = object({ deviceId: text(100), purpose: { enum: ['maintenance', 'exam', 'pin', 'wifi'] }, reason: text(500, 5) });
export const examSchema = object(
  { title: text(120, 2), batches: list(text(100), 200, 1), packageName: pkg, extraPackages: list(pkg, 10), entryMinutes: int(0, 120), startsAt: { type: 'string', format: 'date-time' }, endsAt: { type: 'string', format: 'date-time' }, mandatory: flag, appMayFinish: flag, minBattery: int(0, 100), blockCamera: flag, blockBluetooth: flag },
  ['title', 'batches', 'packageName', 'startsAt', 'endsAt']
);
const moment = { type: 'string', format: 'date-time' };
export const monitorSchema = object({ batchId: text(100) }, []);
export const violationsSchema = object({ batchId: text(100), from: moment, to: moment }, []);
export const classActionSchema = object({ batchId: text(100), action: { enum: ['LOCK', 'UNLOCK', 'MESSAGE', 'LOCK_SCREEN'] }, message: text(300, 0) }, ['batchId', 'action']);
export const examIdSchema = object({ examId: text(100) });
export const refreshAppSchema = { anyOf: [object({ packageName: pkg, batches: list(text(100), 200, 1) }), object({ packageName: pkg, allTablets: { const: true } })] };
export const appOptionsSchema = object({ appId: text(100), clearOnUpdate: flag, examApp: flag }, ['appId']);
export const checkAppSchema = object({ appId: text(100), acceptNewSigner: flag }, ['appId']);

const time = { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' };
/** Payloads of the policy settings that only the new tablet app understands. */
export const settingSchemas = {
  SET_SCHEDULE: object({
    timeZone: text(60),
    periods: { type: 'array', maxItems: 30, items: object({ days: list(int(1, 7), 7, 1), start: time, end: time }) },
    afterHoursApps: list({ anyOf: [pkg, object({ packageName: pkg, appUrl: { type: 'string', maxLength: 2000 } }, ['packageName'])] }, 200)
  })
};
