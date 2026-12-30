// What the tablets reported in the last days, as counts only. No student names, numbers or addresses are printed. Reads, never writes.
//   node scripts/usage-report.js [days]
import 'dotenv/config';
import mongoose from 'mongoose';

const days = Math.min(Math.max(Number(process.argv[2]) || 2, 1), 14);
const e = process.env;
await mongoose.connect(e.MONGO_URI || `mongodb+srv://${e.DBUSER}:${e.PASSWORD}@${e.DBHOST}/${e.DATABASE}`, { readPreference: 'secondaryPreferred' });
const c = (name) => mongoose.connection.db.collection(name);
const since = new Date(Date.now() - days * 86400000);
const quick = { maxTimeMS: 90000 };
const table = (title, rows) => {
  console.log(`\n== ${title}`);
  if (!rows.length) console.log('  nothing');
  for (const r of rows) console.log(`  ${String(r.n).padStart(7)}  ${r.tablets != null ? `${String(r.tablets).padStart(4)} tablets  ` : ''}${[r._id].flatMap((k) => (k && typeof k === 'object' ? Object.values(k) : [k])).map((v) => String(v ?? '-').slice(0, 90)).join('  |  ')}`);
};
const step = async (title, run) => {
  try {
    table(title, await run());
  } catch (err) {
    console.log(`\n== ${title}\n  could not be read: ${err.codeName ?? err.name}`);
  }
};
const count = (id) => ({ $group: { _id: id, n: { $sum: 1 }, t: { $addToSet: '$deviceId' } } });
const tidy = (limit) => [{ $project: { n: 1, tablets: { $size: '$t' } } }, { $sort: { n: -1 } }, { $limit: limit }];
const log = (match, id, limit = 25) => c('deviceactivitylogs').aggregate([{ $match: { createdAt: { $gt: since }, ...match } }, count(id), ...tidy(limit)], quick).toArray();
const group = (id) => c('devices').aggregate([{ $match: { isdeleted: false } }, { $group: { _id: id, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 40 }], quick).toArray();

console.log(`Report for the last ${days} days, ${new Date().toISOString()}`);
await step('Tablets by Android version', () => group('$androidVersion'));
await step('Tablets by model', () => group('$model'));
await step('Tablets by MDM version', () => group('$mdmVersion'));
await step('Tablets last seen', () => group({ $switch: { branches: [1, 7, 30].map((d) => ({ case: { $gt: ['$lastSeen', new Date(Date.now() - d * 86400000)] }, then: `within ${d} day${d > 1 ? 's' : ''}` })), default: 'longer ago' } }));
await step('Tablets with a serial number', () => group({ $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$serialNumber', ''] } }, 5] }, 'yes', 'no'] }));
await step('New app: rules that are not active', () => c('devices').aggregate([{ $match: { isdeleted: false, 'compliance.controls': { $exists: true } } }, { $unwind: '$compliance.controls' }, { $match: { 'compliance.controls.status': 'FAILED' } }, { $group: { _id: { rule: '$compliance.controls.key', reason: '$compliance.controls.reason' }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 30 }], quick).toArray());
await step('What was reported', () => log({}, '$activityType', 60));
await step('Apps students opened although they are not allowed', () => log({ activityType: { $in: ['POLICY_VIOLATION', 'APP_BLOCKED', 'UNKNOWN_APP_INSTALL_ATTEMPT', 'MDM_TAMPER_ATTEMPT'] } }, { type: '$activityType', app: '$meta.packageName' }, 60));
await step('Attempts by hour of the day (India)', () => c('deviceactivitylogs').aggregate([{ $match: { createdAt: { $gt: since }, activityType: 'POLICY_VIOLATION' } }, count({ $hour: { date: '$createdAt', timezone: 'Asia/Kolkata' } }), ...tidy(24)], quick).toArray());
await step('App installs that failed', () => log({ activityType: 'INSTALL_FAILED' }, { app: '$meta.packageName', reason: '$meta.reason' }, 20));
await step('Exams interrupted', () => log({ activityType: { $in: ['EXAM_INTERRUPTED', 'EXAM_REFUSED'] } }, { type: '$activityType', reason: '$meta.reason' }, 20));
await step('Tablets that connect again and again (more than 100 times)', async () => {
  const rows = await c('deviceactivitylogs').aggregate([{ $match: { createdAt: { $gt: since }, activityType: 'DEVICE_CONNECTED' } }, { $group: { _id: '$deviceId', n: { $sum: 1 } } }, { $match: { n: { $gt: 100 } } }], quick).toArray();
  return rows.length ? [{ _id: `tablets, the most busy one ${Math.max(...rows.map((r) => r.n))} times`, n: rows.length }] : [];
});
await step('Commands and how they ended', () => c('commandlogs').aggregate([{ $match: { sentAt: { $gt: since } } }, count({ type: '$type', status: '$status' }), ...tidy(40)], quick).toArray());
await step('Why commands failed', () => c('commandlogs').aggregate([{ $match: { sentAt: { $gt: since }, status: 'FAILURE' } }, count({ type: '$type', message: { $substrCP: [{ $ifNull: ['$resultMsg', ''] }, 0, 80] } }), ...tidy(30)], quick).toArray());
await mongoose.disconnect();
console.log('\nEnd of the report. Please copy everything.');
