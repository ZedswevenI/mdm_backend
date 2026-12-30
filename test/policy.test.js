import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, until, wait } from './harness.js';

let s, admin;
const APPS = [{ packageName: 'com.example.student', appUrl: '' }];
const FORM = (kiosk) => ['ENABLE_WIFI', 'DISABLE_MOBILE_DATA', 'BLOCK_USB_DEBUGGING', 'BLOCK_FACTORY_RESET', 'BLOCK_SAFE_BOOT', 'BLOCK_APP_STORES', 'DISABLE_STATUS_BAR', 'DISABLE_RECENT_APPS', kiosk ? 'ENABLE_MDM_LAUNCHER' : 'DISABLE_MDM_LAUNCHER'].map((type) => ({ type, payload: {} }));
const at = (t, type) => t.types().indexOf(type);
const status = async (deviceId) => (await s.db.collection('devicepolicies').findOne({ deviceId, isdeleted: false }))?.applyStatus;
const addPolicy = (id, commands, batch) => s.db.collection('policygroups').insertOne({ policyId: id, name: id, commands, batches: [batch], isActive: true, isdeleted: false, isDefault: false });
const addStudent = (n, batch, more = {}) =>
  s.db.collection('students').insertOne({ studentId: `s-${n}`, enrollmentNumber: `E-${n}`, name: `Student ${n}`, batchId: batch, deviceId: null, isActive: true, tabAccessEnabled: true, isdeleted: false, ...more });
const assign = (n, deviceId) => s.post('/api/web/students/assign-device', { studentId: `s-${n}`, deviceId }, admin);

before(async () => {
  s = await start();
  await s.addUser('admin');
  admin = await s.login('admin@test.local');
});
after(() => s?.stop());

test('kiosk off comes first, so later protections stay on', async () => {
  await addPolicy('p-off', FORM(false), 'b-off');
  await addStudent('off', 'b-off');
  const t = await s.tablet('t-off');
  await assign('off', 't-off');
  await until(() => at(t, 'BLOCK_APP_STORES') >= 0);
  for (const type of ['BLOCK_FACTORY_RESET', 'BLOCK_APP_STORES', 'DISABLE_STATUS_BAR', 'BLOCK_SAFE_BOOT']) assert.ok(at(t, 'DISABLE_MDM_LAUNCHER') < at(t, type), type);
  t.got.length = 0;
  await s.post('/api/web/policy/apply', { policyId: 'p-off' }, admin);
  await until(() => at(t, 'BLOCK_APP_STORES') >= 0);
  assert.ok(!t.got.some((m) => m.type === 'POLICY_PUSH'), 'sent one by one, so each gets an answer');
  assert.ok(at(t, 'DISABLE_MDM_LAUNCHER') < at(t, 'BLOCK_FACTORY_RESET'));
  await t.close();
});

test('commands the tablet cannot carry out are not sent, old app lists are converted', async () => {
  await addPolicy('p-old', [...FORM(true), { type: 'DISABLE_WIFI', payload: {} }, { type: 'HIDE_ALL_APPS', payload: {} }, { type: 'SET_APP_ALLOWLIST', payload: { packages: ['com.old.app'] } }], 'b-old');
  await addStudent('old', 'b-old');
  const t = await s.tablet('t-old');
  await assign('old', 't-old');
  await until(() => t.types().at(-1) === 'SET_APP_CONFIG');
  assert.ok(!t.types().some((x) => ['DISABLE_WIFI', 'HIDE_ALL_APPS'].includes(x)));
  assert.deepEqual(t.got.find((m) => m.type === 'SET_APP_ALLOWLIST').payload.apps, [{ packageName: 'com.old.app', appUrl: '' }]);
  assert.equal(t.types().filter((x) => x === 'DISABLE_RECENT_APPS').length, 1);
  assert.ok(at(t, 'DISABLE_RECENT_APPS') > at(t, 'SET_APP_ALLOWLIST'));
  await t.close();
  assert.equal((await s.post('/api/web/policy/create', { name: 'No wifi', commands: [{ type: 'DISABLE_WIFI' }] }, admin)).status, 422);
  assert.equal((await s.post('/api/web/commands/send', { deviceId: 't-old', type: 'DISABLE_WIFI' }, admin)).status, 400);
});

test('a policy is applied only when the tablet says so', async () => {
  await addPolicy('p-st', [...FORM(true), { type: 'SET_APP_ALLOWLIST', payload: { apps: APPS } }], 'b-st');
  await addStudent('st', 'b-st');
  let t = await s.tablet('t-st', () => null);
  await assign('st', 't-st');
  await wait(300);
  assert.equal(await status('t-st'), 'PENDING', 'no answer yet');
  await t.close();
  await wait(3100);
  t = await s.tablet('t-st', (type) => (type === 'BLOCK_FACTORY_RESET' ? 'FAILURE' : 'SUCCESS'));
  await until(async () => (await status('t-st')) === 'PARTIAL');
  t.answer = (type) => (type === 'DISABLE_MOBILE_DATA' ? 'FAILURE' : 'SUCCESS');
  await s.post('/api/web/policy/apply', { policyId: 'p-st' }, admin);
  await until(async () => (await status('t-st')) === 'APPLIED', 3000);
  t.answer = () => 'FAILURE';
  await s.post('/api/web/policy/apply', { policyId: 'p-st' }, admin);
  await until(async () => (await status('t-st')) === 'FAILED');

  t.got.length = 0;
  await s.post('/api/web/policy/update', { policyId: 'p-st', isActive: false }, admin);
  await s.post('/api/web/policy/update', { policyId: 'p-st', name: 'New name' }, admin);
  await wait(300);
  assert.deepEqual(t.types(), [], 'renaming or deactivating sends nothing');
  await t.close();
});

test('switching tablet access off really locks the tablet', async () => {
  await addPolicy('p-ac', [...FORM(true), { type: 'SET_APP_ALLOWLIST', payload: { apps: APPS } }], 'b-ac');
  await addStudent('ac', 'b-ac');
  await addStudent('ac2', 'b-ac');
  const t = await s.tablet('t-ac');
  await assign('ac', 't-ac');
  await wait(200);
  t.got.length = 0;
  const toggle = (on) => s.post('/api/web/students/toggle-access', { studentId: 's-ac', tabAccessEnabled: on }, admin);
  await toggle(false);
  await until(() => at(t, 'LOCK_SCREEN') >= 0);
  assert.deepEqual(t.got.find((m) => m.type === 'SET_APP_ALLOWLIST').payload.apps, []);
  const lock = async () => (await s.db.collection('devices').findOne({ deviceId: 't-ac' })).lockStatus;
  assert.equal(await lock(), 'HARD_LOCK');
  t.got.length = 0;
  await toggle(true);
  await until(() => at(t, 'SET_APP_ALLOWLIST') >= 0);
  assert.equal(t.got.find((m) => m.type === 'SET_APP_ALLOWLIST').payload.apps.length, 1);
  assert.equal(await lock(), 'UNLOCKED');
  await toggle(false);
  await s.post('/api/web/students/unassign-device', { studentId: 's-ac' }, admin);
  assert.equal(await lock(), 'UNLOCKED', 'the next student does not inherit the lock');
  await assign('ac2', 't-ac');
  assert.equal(await lock(), 'UNLOCKED');
  await t.close();
});

test('a tablet must be released before it is deleted', async () => {
  const t = await s.tablet('t-del');
  const del = (more) => s.post('/api/web/devices/delete', { deviceId: 't-del', ...more }, admin);
  assert.equal((await del()).status, 409);
  await s.post('/api/web/commands/send', { deviceId: 't-del', type: 'REMOVE_MDM' }, admin);
  await until(async () => (await s.db.collection('devices').findOne({ deviceId: 't-del' })).releasedAt);
  assert.equal((await del()).status, 200);
  t.ws.terminate();
  await s.db.collection('devices').insertOne({ deviceId: 't-lost', isdeleted: false });
  assert.equal((await s.post('/api/web/devices/delete', { deviceId: 't-lost', force: true }, admin)).status, 200);
});

test('urgent broadcasts are not delivered days later', async () => {
  const t = await s.tablet('t-on');
  await s.db.collection('devices').insertOne({ deviceId: 't-away', isdeleted: false });
  const r = await s.post('/api/web/commands/broadcast', { type: 'REBOOT' }, admin);
  assert.equal(r.body.data.offlineQueued, 0);
  assert.ok(r.body.data.sentCount >= 1);
  const q = await s.post('/api/web/commands/broadcast', { type: 'INSTALL_APP', payload: { url: 'https://x.test/a.apk' } }, admin);
  assert.ok(q.body.data.offlineQueued >= 1);
  await t.close();
});

test('a failed screenshot is reported at once', async () => {
  const t = await s.tablet('t-shot', () => 'FAILURE');
  const began = Date.now();
  const r = await s.post('/api/web/commands/send', { deviceId: 't-shot', type: 'REQUEST_SCREENSHOT' }, admin);
  assert.ok(r.status >= 400 && Date.now() - began < 5000);
  await t.close();
});

test('locked tablets are counted, and activity can be listed for all tablets', async () => {
  // The second one is an old entry: nobody has it, and it is offline
  await s.db.collection('devices').insertMany(['t-lk', 't-left'].map((deviceId) => ({ deviceId, isdeleted: false, lockStatus: 'HARD_LOCK' })));
  await s.db.collection('students').insertOne({ studentId: 's-lk', enrollmentNumber: 'E-lk', name: 'Locked', batchId: 'b-x', deviceId: 't-lk', isActive: true, isdeleted: false });
  assert.equal((await s.post('/api/web/analytics/system', {}, admin)).body.data.devices.locked, 1);
  assert.ok((await s.post('/api/web/devices/activity-log', { limit: 10, page: 1 }, admin)).body.data.logs.length > 0);
});

test('one student can be found by tablet', async () => {
  await s.db.collection('students').updateOne({ studentId: 's-st' }, { $set: { deviceId: 't-find' } });
  const r = await s.post('/api/web/students/list', { deviceId: 't-find' }, admin);
  assert.deepEqual(r.body.data.students.map((x) => x.studentId), ['s-st']);
});
