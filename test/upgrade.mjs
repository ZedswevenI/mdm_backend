// Runs the previous version of this server, fills it with data, starts the current version on the same database, and goes back.
// Usage: node test/upgrade.mjs <folder with the previous version and its packages, whose connect.js reads MONGO_URI>
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { newSigningKey } from '../src/device/crypto.js';
import { until, wait } from './harness.js';

const OLD = process.argv[2];
const NEW = fileURLToPath(new URL('..', import.meta.url));
const PORT = 3077;
const base = `http://127.0.0.1:${PORT}`;
const uri = `mongodb://127.0.0.1:27017/z7i_mdm_test_upgrade_${randomBytes(3).toString('hex')}`;
const PASSWORD = 'Old-admin-pass-1';
let failed = 0;
let count = 0;
const ok = (name, value, more = '') => {
  count++;
  if (!value) failed++;
  console.log(value ? 'PASS' : 'FAIL', name, value ? '' : JSON.stringify(more)?.slice(0, 400));
};
const common = { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(PORT), MONGO_URI: uri, EXTERNAL_API_KEY: 'old-external-key', SEED_ADMIN_EMAIL: 'boss@test.local', SEED_ADMIN_PASSWORD: PASSWORD, SERVER_PUBLIC_URL: 'https://mdm.test', IMS_API_URL: 'http://127.0.0.1:9', LOG_LEVEL: 'info' };
const oldEnv = { ...common, JWT_SECRET: 'short', JWT_REFRESH_SECRET: 'short2' };
const newEnv = { ...common, JWT_SECRET: randomBytes(48).toString('hex'), JWT_REFRESH_SECRET: randomBytes(48).toString('hex'), DEVICE_SIGNING_KEY: newSigningKey(), ALLOW_LEGACY_TABLETS: 'true', TRUST_PROXY: '1', MFA_REQUIRED: 'false', UPLOADS_PATH: `${OLD}/uploads` };
const run = async (cwd, env) => {
  const child = spawn(process.execPath, ['server.js'], { cwd, env });
  const out = { text: '' };
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (out.text += d));
  await until(async () => {
    if (child.exitCode !== null) throw new Error(out.text);
    return fetch(`${base}/health`).then((r) => r.ok, () => false);
  }, 30000);
  return { out, stop: () => new Promise((r) => { child.once('exit', r); child.kill(); }) };
};
const post = async (path, body = {}, headers = {}) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const login = async () => {
  const r = await post('/api/web/auth/login', { email: 'boss@test.local', password: PASSWORD });
  return { status: r.status, headers: { Authorization: `Bearer ${r.body?.data?.accessToken}` } };
};
/** An old tablet: no key of its own, connects by its id and answers everything. */
const tablet = async (deviceId) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/${deviceId}`);
  const got = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    got.push(m);
    if (m.commandId) ws.send(JSON.stringify({ event: 'COMMAND_RESULT', commandId: m.commandId, status: 'SUCCESS', message: 'ok' }));
  });
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
  ws.send(JSON.stringify({ event: 'REGISTER', model: 'SM-X406B', androidVersion: '16', batteryLevel: 80 }));
  await wait(1200);
  const types = () => got.flatMap((m) => (m.type === 'POLICY_PUSH' ? [`POLICY_PUSH(${m.payload.commands.map((c) => c.type)})`] : [m.type ?? m.event]));
  return { ws, got, types, close: () => new Promise((r) => { ws.once('close', r); ws.close(); }) };
};

const db = await mongoose.createConnection(uri).asPromise();
let server;
try {
  // ── The old version, in use ──
  server = await run(OLD, oldEnv);
  let admin = (await login()).headers;
  await db.collection('batches').insertOne({ batchId: 'b1', batchName: 'Class A', batchCode: 'A', isActive: true, isdeleted: false });
  await db.collection('students').insertMany(['1', '2', '3'].map((n) => ({ studentId: `s${n}`, enrollmentNumber: `E${n}`, name: `Student ${n}`, batchId: 'b1', deviceId: null, isActive: true, tabAccessEnabled: true, isdeleted: false, createdAt: new Date() })));
  for (const n of ['1', '2', '3']) await (await tablet(`old-${n}`)).close();
  ok('old: app added', (await post('/api/web/apps/create', { appName: 'Zeal', packageName: 'com.suguna.suguna_assignment_app', appUrl: 'https://files.test/z.apk' }, admin)).status < 300);
  const commands = ['ENABLE_WIFI', 'ENABLE_MDM_LAUNCHER', 'DISABLE_STATUS_BAR', 'BLOCK_USB_DEBUGGING', 'BLOCK_FACTORY_RESET', 'BLOCK_APP_STORES'].map((type) => ({ type, payload: {} }));
  commands.push({ type: 'SET_APP_ALLOWLIST', payload: { apps: [{ packageName: 'com.suguna.suguna_assignment_app', appName: 'Zeal', appUrl: 'https://files.test/z.apk' }] } });
  const made = await post('/api/web/policy/create', { name: 'Class A', commands, batches: ['b1'] }, admin);
  ok('old: policy created', made.status < 300, made);
  const policyId = made.body.data.policyId;
  let t1 = await tablet('old-1');
  let t2 = await tablet('old-2');
  for (const n of ['1', '2']) { const r = await post('/api/web/students/assign-device', { studentId: `s${n}`, deviceId: `old-${n}` }, admin); ok(`old: tablet ${n} given to a student`, r.status < 300, r); }
  await wait(800);
  await post('/api/web/students/toggle-access', { studentId: 's2', tabAccessEnabled: false }, admin);
  await wait(500);
  await t1.close(); await t2.close();
  t1 = await tablet('old-1'); t2 = await tablet('old-2');
  const before = { t1: t1.types(), t2: t2.types() };
  console.log('  sent on reconnecting, old version:', JSON.stringify(before));
  const lists = ['/devices/list', '/students/list', '/policy/list', '/batches/list', '/apps/list', '/users/list', '/wallpaper/list', '/dashboard/stats'];
  const totals = {};
  for (const l of lists) totals[l] = (await post(`/api/web${l}`, {}, admin)).body?.data?.total;
  const locks = await db.collection('devices').find().sort({ deviceId: 1 }).project({ _id: 0, deviceId: 1, lockStatus: 1 }).toArray();
  await server.stop();

  // ── The new version on the same data ──
  server = await run(NEW, newEnv);
  ok('new: old admin password works', (await login()).status === 200);
  ok('new: sessions signed with the weak key have ended', (await post('/api/web/devices/list', {}, admin)).status === 401);
  admin = (await login()).headers;
  for (const l of lists) { const r = await post(`/api/web${l}`, {}, admin); ok(`new: ${l} shows the same data`, r.status === 200 && r.body.data?.total === totals[l], [r.status, r.body?.data?.total, totals[l]]); }
  t1 = await tablet('old-1'); t2 = await tablet('old-2');
  const after = { t1: t1.types(), t2: t2.types() };
  console.log('  sent on reconnecting, new version:', JSON.stringify(after));
  ok('new: old tablets connect and are online', (await db.collection('devices').countDocuments({ deviceId: { $in: ['old-1', 'old-2'] }, connected: true })) === 2);
  ok('new: locks are unchanged', JSON.stringify(await db.collection('devices').find().sort({ deviceId: 1 }).project({ _id: 0, deviceId: 1, lockStatus: 1 }).toArray()) === JSON.stringify(locks), locks);
  ok('new: nothing is unlocked or erased by the update', !JSON.stringify(after).match(/FACTORY_RESET|REMOVE|UNINSTALL|CLEAR_APP|DISABLE_MDM_LAUNCHER/) || JSON.stringify(after) === JSON.stringify(before), after);
  t1.got.length = 0;
  const cmd = await post('/api/web/commands/send', { deviceId: 'old-1', type: 'LOCK_SCREEN' }, admin);
  await wait(400);
  ok('new: a command reaches an old tablet', cmd.status === 200 && t1.types().includes('LOCK_SCREEN'), [cmd, t1.types()]);
  t1.got.length = 0;
  const apply = await post('/api/web/policy/apply', { policyId }, admin);
  await wait(800);
  ok('new: a policy reaches an old tablet, with its app', apply.status === 200 && /SET_APP_ALLOWLIST/.test(t1.types().join()) && JSON.stringify(t1.got).includes('com.suguna.suguna_assignment_app'), [apply, t1.types()]);
  ok('new: a new old-type tablet can still register', !!(await (await tablet('old-9')).close(), await db.collection('devices').findOne({ deviceId: 'old-9' })));
  const verify = await post('/api/mob/student/verify', { enrollmentNumber: 'E3', deviceId: 'old-3' });
  ok('new: the old student screen still works', verify.status !== 410 && verify.status < 500, verify);
  const access = await post('/api/web/students/toggle-access', { studentId: 's2', tabAccessEnabled: true }, admin);
  await wait(500);
  ok('new: a locked old tablet can be unlocked', access.status === 200 && t2.types().includes('ENABLE_MDM_LAUNCHER'), [access, t2.types()]);
  const edit = await post('/api/web/policy/update', { policyId, name: 'Class A edited' }, admin);
  ok('new: an old policy can be edited', edit.status === 200, edit);
  ok('new: no server errors', !/Unhandled|Uncaught|\berror\b.*(index|E11000|Cast)/i.test(server.out.text), server.out.text.match(/.*(Unhandled|Uncaught|E11000|Cast).*/i)?.[0]);
  await t1.close(); await t2.close();
  await server.stop();

  // ── And back ──
  server = await run(OLD, oldEnv);
  admin = (await login()).headers;
  for (const l of lists.slice(0, 5)) ok(`back to old: ${l} works`, (await post(`/api/web${l}`, {}, admin)).status === 200);
  t1 = await tablet('old-1');
  t1.got.length = 0;
  await post('/api/web/commands/send', { deviceId: 'old-1', type: 'LOCK_SCREEN' }, admin);
  await wait(400);
  ok('back to old: tablets connect and obey', t1.types().includes('LOCK_SCREEN'), t1.types());
  await t1.close();
} catch (e) {
  failed++;
  console.log('STOPPED', e.stack.slice(0, 1500));
} finally {
  await server?.stop();
  await db.dropDatabase();
  await db.close();
  console.log(`${count - failed} of ${count} passed`);
  process.exit(failed ? 1 : 0);
}
