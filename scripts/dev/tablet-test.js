// The staff side of the tablet tests, from the command line. Local development only.
//   node --env-file=.env scripts/dev/tablet-test.js <step> [values]
import mongoose from 'mongoose';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { signerOf } from '../../src/device/apk.js';

const uri = process.env.MONGO_URI ?? '';
if (process.env.NODE_ENV !== 'development' || !/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) throw new Error('Only for a local development database');
const base = `http://127.0.0.1:${process.env.PORT || 3000}`;
const V2 = '/api/web/v2';
await mongoose.connect(uri);
const db = mongoose.connection.db;
const post = async (path, body, headers = {}) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path}: ${r.status} ${json.message ?? ''}`);
  return json.data ?? json;
};
const login = await post('/api/web/auth/login', { email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD });
const admin = { authorization: `Bearer ${login.token ?? login.accessToken}` };
const newest = async () => (await db.collection('devices').find({ isdeleted: false, keyThumbprint: { $ne: null } }).sort({ registeredAt: -1 }).limit(1).next())?.deviceId;
const at = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
const [step, ...args] = process.argv.slice(2);

const steps = {
  /** setup <package,package> */
  async setup(apps = '') {
    const commands = [{ type: 'SET_APP_ALLOWLIST', payload: { apps: apps.split(',').filter(Boolean).map((packageName) => ({ packageName })) } }];
    await db.collection('policygroups').updateOne({ policyId: 'tablet-test' }, { $set: { name: 'Tablet test', batches: ['tablet-test'], isActive: true, isdeleted: false, isDefault: false, commands } }, { upsert: true });
    for (const [id, name] of [['1', 'Test Student One'], ['2', 'Test Student Two']])
      await db.collection('students').updateOne({ studentId: `tablet-test-${id}` }, { $set: { enrollmentNumber: `TT-58${id}`, name, batchId: 'tablet-test', isActive: true, tabAccessEnabled: true, isdeleted: false }, $setOnInsert: { deviceId: null } }, { upsert: true });
    return 'ready';
  },
  /** apps <package,package>: changes the approved apps of the test class, as the dashboard would */
  apps: (list) => post('/api/web/policy/update', { policyId: 'tablet-test', commands: [{ type: 'SET_APP_ALLOWLIST', payload: { apps: list.split(',').map((packageName) => ({ packageName, appUrl: '' })) } }] }, admin),
  /** wallpaper <jpg or png>, or "none": uploads it and sets it for the test class */
  async wallpaper(file) {
    const policy = await db.collection('policygroups').findOne({ policyId: 'tablet-test' });
    const commands = policy.commands.filter((c) => c.type !== 'SET_WALLPAPER');
    if (file !== 'none') {
      const form = new FormData();
      form.append('wallpaper', new Blob([readFileSync(file)], { type: file.endsWith('png') ? 'image/png' : 'image/jpeg' }), 'wallpaper');
      const r = await (await fetch(`${base}/api/web/wallpaper/upload`, { method: 'POST', headers: admin, body: form })).json();
      if (!r.success) throw new Error(r.message);
      commands.push({ type: 'SET_WALLPAPER', payload: { url: r.data.wallpaperUrl } });
    }
    await post('/api/web/policy/update', { policyId: 'tablet-test', commands }, admin);
    return commands.at(-1);
  },
  /** examapp <package>: lets this app start the exam lock itself */
  async examapp(packageName) {
    await db.collection('whitelistedapps').updateOne({ packageName }, { $set: { examApp: true, isdeleted: false }, $setOnInsert: { appId: `tablet-test-${packageName}`, appName: packageName, appUrl: '' } }, { upsert: true });
    return steps.refresh(packageName);
  },
  /** refresh <package>: for the test class */
  refresh: (packageName) => post(`${V2}/apps/refresh`, { packageName, batches: ['tablet-test'] }, admin),
  code: () => post(`${V2}/enrollment/create`, { label: 'Tablet test' }, admin),
  async assign(id = '1') { return post('/api/web/students/assign-device', { studentId: `tablet-test-${id}`, deviceId: await newest() }, admin); },
  unassign: (id = '1') => post('/api/web/students/unassign-device', { studentId: `tablet-test-${id}` }, admin),
  async command(type, packageName) { return post('/api/web/commands/send', { deviceId: await newest(), type, ...(packageName && { payload: { packageName } }) }, admin); },
  async lock() { return post('/api/ext/device/lock', { deviceId: await newest(), lockType: 'HARD_LOCK' }, { 'x-api-key': process.env.EXTERNAL_API_KEY }); },
  async unlock() { return post('/api/ext/device/unlock', { deviceId: await newest() }, { 'x-api-key': process.env.EXTERNAL_API_KEY }); },
  /** staffcode maintenance|exam|pin|wifi */
  async staffcode(purpose) { return post(`${V2}/recovery-code`, { deviceId: await newest(), purpose, reason: 'Tablet test' }, admin); },
  /** exam <package> <apk file> <starts in minutes> <ends in minutes> */
  async exam(packageName, file, start, end) {
    const apk = readFileSync(file);
    await db.collection('whitelistedapps').updateOne({ packageName }, { $set: { appId: `tablet-test-${packageName}`, appName: packageName, appUrl: 'https://files.invalid/exam.apk', sha256: createHash('sha256').update(apk).digest('base64url'), signerSha256: signerOf(apk), isdeleted: false } }, { upsert: true });
    return post(`${V2}/exams/create`, { title: 'Tablet test', batches: ['tablet-test'], packageName, startsAt: at(+start), endsAt: at(+end), minBattery: 10 }, admin);
  },
  cancel: (examId) => post(`${V2}/exams/cancel`, { examId }, admin),
  async state() {
    const deviceId = await newest();
    const [d, p, c, e] = await Promise.all([
      db.collection('devices').findOne({ deviceId }), db.collection('devicepolicies').findOne({ deviceId, isdeleted: false }),
      db.collection('commandlogs').find({ deviceId }).sort({ seq: -1 }).limit(3).toArray(), db.collection('deviceactivitylogs').find({ deviceId }).sort({ createdAt: -1 }).limit(12).toArray()
    ]);
    return { deviceId, model: d?.model, mode: d?.compliance?.mode, policy: p?.applyStatus, notActive: d?.compliance?.controls?.filter((x) => x.status !== 'APPLIED').map((x) => `${x.key}: ${x.status} ${x.reason ?? ''}`), commands: c.map((x) => `${x.type} ${x.status} ${x.message ?? ''}`), events: e.map((x) => `${x.activityType} ${JSON.stringify(x.meta ?? {}).slice(0, 90)}`) };
  }
};
try {
  if (!steps[step]) throw new Error(`Steps: ${Object.keys(steps).join(', ')}`);
  console.log(JSON.stringify(await steps[step](...args), null, 1));
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
