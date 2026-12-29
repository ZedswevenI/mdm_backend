import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { launch, PASSWORD, serverEnv, start, until, wait } from './harness.js';

let s, root, admin, operator;
before(async () => {
  s = await start({ WIFI_SSID: 'TestNet', WIFI_PASSWORD: 'wifi-secret-value' });
  await s.addUser('admin');
  await s.addUser('operator');
  [root, admin, operator] = await Promise.all(['root', 'admin', 'operator'].map((n) => s.login(`${n}@test.local`)));
  await s.db.collection('devices').insertOne({ deviceId: 'dev-1', isdeleted: false });
  await s.db.collection('deviceactivitylogs').insertOne({ deviceId: 'dev-1', activityType: 'LOCATION_UPDATED', meta: { latitude: 1 }, createdAt: new Date() });
});
after(() => s?.stop());

const LOG = '/api/web/devices/activity-log';
test('activity history needs a login', async () => {
  assert.equal((await s.post(LOG, { deviceId: 'dev-1' })).status, 401);
  assert.equal((await s.post(LOG, { deviceId: 'dev-1' }, operator)).body.data.total, 1);
});

test('query operators are refused in place of values', async () => {
  const evil = { $ne: null };
  const cases = [
    [LOG, { deviceId: evil }], ['/api/web/devices/view', { deviceId: evil }], ['/api/web/devices/command-history', { deviceId: evil }],
    ['/api/web/devices/device-policy', { deviceId: evil }], ['/api/web/devices/activity-summary', { deviceId: evil }], ['/api/web/batches/view', { batchId: evil }],
    ['/api/web/batches/list', { isActive: evil }], ['/api/web/users/list', { role: evil }], ['/api/web/policy/list', { isActive: evil }],
    ['/api/web/policy/unmapped-batches', { policyId: evil }], ['/api/web/wallpaper/delete', { filename: evil }]
  ];
  for (const [path, body] of cases) assert.equal((await s.post(path, body, admin)).status, 422, path);
});

test('search text is not run as a pattern', async () => {
  for (const path of ['/api/web/students/list', '/api/web/apps/list']) assert.equal((await s.post(path, { search: '(' }, admin)).status, 200, path);
});

test('nobody can create a super admin through the old endpoint', async () => {
  const body = { full_name: 'Evil', email: 'evil@test.local', password: PASSWORD, role: 'super_admin' };
  await s.post('/api/web/auth/create-admin', body, operator);
  assert.equal(await s.db.collection('users').countDocuments({ email: 'evil@test.local' }), 0);
});

test('admins cannot create or change super admins', async () => {
  const body = { full_name: 'New Boss', email: 'boss@test.local', phone: '9999999999', password: PASSWORD, role: 'super_admin' };
  assert.equal((await s.post('/api/web/users/create', body, admin)).status, 403);
  const { userId } = await s.db.collection('users').findOne({ email: 'root@test.local' });
  assert.equal((await s.post('/api/web/users/toggle', { userId, isActive: false }, admin)).status, 403);
  assert.equal((await s.post('/api/web/users/update', { userId, email: 'taken@test.local' }, admin)).status, 403);
  assert.equal((await s.post('/api/web/users/toggle', { userId, isActive: false }, root)).status, 400, 'own account');
  assert.equal((await s.post('/api/web/users/create', { ...body, role: 'operator' }, admin)).status, 201);
});

const SEND = '/api/web/commands/send';
const CAST = '/api/web/commands/broadcast';
test('operators can only send basic commands', async () => {
  for (const type of ['FACTORY_RESET', 'REMOVE_MDM', 'INSTALL_APP', 'DISABLE_MDM_LAUNCHER', 'GET_LOCATION', 'REQUEST_SCREENSHOT'])
    assert.equal((await s.post(SEND, { deviceId: 'dev-1', type }, operator)).status, 403, type);
  assert.equal((await s.post(SEND, { deviceId: 'dev-1', type: 'LOCK_SCREEN' }, operator)).status, 503, 'allowed, tablet offline');
  assert.equal((await s.post(CAST, { type: 'LOCK_SCREEN' }, operator)).status, 403);
});

test('nobody can wipe or release every tablet at once', async () => {
  for (const type of ['FACTORY_RESET', 'REMOVE_MDM', 'DISABLE_MDM_LAUNCHER', 'CLEAR_APP_DATA'])
    for (const path of [CAST, `${CAST}/old`]) {
      const r = await s.post(path, { type }, root);
      assert.ok(r.status === 403 || r.body?.success === undefined, `${type} ${path}`);
    }
  assert.equal(await s.db.collection('pendingcommands').countDocuments({}), 0);
});

test('apps can only be installed from https addresses', async () => {
  assert.equal((await s.post(SEND, { deviceId: 'dev-1', type: 'INSTALL_APP', payload: { url: 'http://x.test/a.apk' } }, admin)).status, 422);
  assert.equal((await s.post(CAST, { type: 'INSTALL_APP', payload: {} }, admin)).status, 422);
});

test('commands record who sent them', async () => {
  await s.post(SEND, { deviceId: 'dev-1', type: 'GET_DEVICE_INFO' }, admin);
  assert.equal((await s.db.collection('commandlogs').findOne({ type: 'GET_DEVICE_INFO' })).issuedBy, 'u-admin');
});

test('enrolment QR needs an administrator', async () => {
  for (const path of ['qr', 'qr-data']) {
    const get = (headers) => fetch(`${s.base}/api/mob/enroll/${path}`, { headers });
    assert.equal((await get()).status, 401, path);
    assert.equal((await get(operator)).status, 403, path);
    assert.equal((await get(admin)).status, 404, 'allowed, no APK in tests');
  }
});

test('a student cannot be moved to another tablet by the tablet itself', async () => {
  await s.db.collection('students').insertOne({ studentId: 's-1', enrollmentNumber: 'E1', name: 'Test', batchId: 'b', deviceId: 'dev-1', isActive: true, tabAccessEnabled: true, isdeleted: false });
  await s.db.collection('devices').insertOne({ deviceId: 'dev-evil', isdeleted: false });
  assert.equal((await s.post('/api/mob/student/register-device', { enrollmentNumber: 'E1', deviceId: 'dev-evil' })).status, 400);
  assert.equal((await s.db.collection('students').findOne({ studentId: 's-1' })).deviceId, 'dev-1');
  assert.equal((await s.post('/api/mob/student/register-device', { enrollmentNumber: 'E1', deviceId: 'dev-1' })).status, 200);
});

test('repeated wrong passwords are blocked', async () => {
  await s.addUser('operator', 'victim');
  const tries = [];
  for (let i = 0; i < 12; i++) tries.push((await s.post('/api/web/auth/login', { email: 'victim@test.local', password: 'wrong' })).status);
  assert.equal(tries.at(-1), 429);
  assert.equal((await s.post('/api/web/auth/login', { email: 'operator@test.local', password: PASSWORD })).status, 200, 'others still work');
});

test('a tablet cannot answer for another tablet', async () => {
  await s.db.collection('commandlogs').insertOne({ commandId: 'c-1', deviceId: 'dev-1', type: 'X', status: 'SENT' });
  const other = await s.tablet('dev-2');
  other.send({ event: 'COMMAND_RESULT', commandId: 'c-1', status: 'SUCCESS', message: 'fake' });
  await wait(400);
  assert.equal((await s.db.collection('commandlogs').findOne({ commandId: 'c-1' })).status, 'SENT');
  await other.close();
  const own = await s.tablet('dev-1');
  own.send({ event: 'COMMAND_RESULT', commandId: 'c-1', status: 'SUCCESS', message: 'ok' });
  await until(async () => (await s.db.collection('commandlogs').findOne({ commandId: 'c-1' })).status === 'SUCCESS');
  await own.close();
});

test('a deactivated user cannot open the live monitor', async () => {
  await s.addUser('operator', 'gone');
  const token = (await s.login('gone@test.local')).Authorization.slice(7);
  await s.db.collection('users').updateOne({ email: 'gone@test.local' }, { $set: { isActive: false } });
  const closed = (t) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws/admin-monitor?token=${t}`);
    ws.on('message', () => { resolve(false); ws.close(); });
    ws.on('close', () => resolve(true));
  });
  assert.equal(await closed(token), true);
  assert.equal(await closed(admin.Authorization.slice(7)), false);
  assert.equal(await closed(jwt.sign({ userId: 'nobody' }, s.env.JWT_SECRET)), true);
});

test('errors do not reveal internals', async () => {
  const r = await s.post('/api/web/auth/refresh', { refreshToken: 'bad' });
  assert.equal(r.status, 401);
  assert.equal(r.body.stack, undefined);
});

test('the admin password never reaches the log', () => assert.ok(!s.out.text.includes(PASSWORD)));

test('the server refuses to start with weak secrets', async () => {
  const uri = 'mongodb://127.0.0.1:1/x?serverSelectionTimeoutMS=300';
  for (const bad of [{ JWT_SECRET: 'change-this-jwt-secret-key' }, { JWT_REFRESH_SECRET: '' }, { JWT_SECRET: 'x'.repeat(64), JWT_REFRESH_SECRET: 'x'.repeat(64) }, { APP_ENV: 'staging', DATABASE: 'z7i_MDM_PROD' }, { DATABASE: 'mdm_staging' }]) {
    const { exited, out } = launch(serverEnv({ PORT: '0', MONGO_URI: uri, ...bad }));
    assert.equal(await exited, 1);
    assert.match(out.text, /\[Config\]/);
  }
});
