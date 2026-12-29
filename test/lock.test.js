import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, until, wait } from './harness.js';

const KEY = { 'x-api-key': 'test-external-key-0123456789abcdef' };
const RELEASING = ['DISABLE_MDM_LAUNCHER', 'REMOVE_MDM', 'HIDE_ALL_APPS', 'SHOW_ALL_APPS', 'ENABLE_STATUS_BAR'];
const APPS = [{ packageName: 'com.example.student', appUrl: '' }];
const COMMANDS = [{ type: 'DISABLE_RECENT_APPS', payload: {} }, { type: 'ENABLE_MDM_LAUNCHER', payload: {} }, { type: 'SET_APP_ALLOWLIST', payload: { apps: APPS } }];
let s, admin;
const policyOf = (deviceId) => s.db.collection('devicepolicies').findOne({ deviceId, isdeleted: false });
const lock = (deviceId, lockType = 'HARD_LOCK') => s.post('/api/ext/device/lock', { deviceId, lockType }, KEY);
const unlock = (deviceId) => s.post('/api/ext/device/unlock', { deviceId }, KEY);
const none = (t) => assert.deepEqual(t.types().filter((x) => RELEASING.includes(x)), []);
const allowlists = (t) => t.got.flatMap((m) => (m.type === 'POLICY_PUSH' ? m.payload.commands : [m])).filter((c) => c.type === 'SET_APP_ALLOWLIST').map((c) => c.payload.apps.length);

const addStudent = async (n, deviceId = null) => {
  await s.db.collection('students').insertOne({ studentId: `s-${n}`, enrollmentNumber: `E-${n}`, name: `Student ${n}`, batchId: 'batch-1', deviceId, isActive: true, tabAccessEnabled: true, isdeleted: false });
};
const assign = (studentId, deviceId) => s.post('/api/web/students/assign-device', { studentId, deviceId }, admin);
const unassign = (studentId) => s.post('/api/web/students/unassign-device', { studentId }, admin);

before(async () => {
  s = await start();
  await s.addUser('admin');
  admin = await s.login('admin@test.local');
  await s.db.collection('policygroups').insertOne({ policyId: 'p-1', name: 'Class', commands: COMMANDS, batches: ['batch-1'], isActive: true, isdeleted: false, isDefault: false });
});
after(() => s?.stop());

test('hard lock keeps the kiosk and removes all apps, unlock restores them', async () => {
  await addStudent('a');
  const t = await s.tablet('t-a');
  await assign('s-a', 't-a');
  await wait(200);
  t.got.length = 0;
  assert.equal((await lock('t-a')).status, 200);
  await until(() => t.types().includes('LOCK_SCREEN'));
  none(t);
  assert.deepEqual(allowlists(t), [0]);
  assert.ok(t.types().indexOf('DISABLE_RECENT_APPS') > t.types().indexOf('SET_APP_ALLOWLIST'), 'open apps are closed after the list is emptied');
  assert.equal((await lock('t-a', 'SOFT_LOCK')).status, 400, 'cannot be weakened to a soft lock');

  t.got.length = 0;
  const r = await s.post('/api/web/policy/apply', { policyId: 'p-1' }, admin);
  assert.equal(r.body.data.sent, 0, 'policy is held back while locked');
  assert.equal((await s.post('/api/mob/student/fetch-policy', { enrollmentNumber: 'E-a', deviceId: 't-a' })).status, 403);
  await wait(200);
  assert.deepEqual(t.got, []);

  assert.equal((await unlock('t-a')).status, 200);
  await until(() => allowlists(t).includes(1));
  await until(() => t.types().at(-1) === 'DISABLE_RECENT_APPS');
  none(t);
  await until(async () => (await policyOf('t-a')).applyStatus === 'APPLIED');
  assert.equal((await s.db.collection('students').findOne({ studentId: 's-a' })).tabAccessEnabled, true);
  await t.close();
});

test('hard lock and unlock reach a tablet that was offline', async () => {
  await addStudent('b');
  let t = await s.tablet('t-b');
  await assign('s-b', 't-b');
  await t.close();
  await wait(3100); // the server refuses faster reconnects
  assert.equal((await lock('t-b')).body.data.commandsSent, false);
  t = await s.tablet('t-b');
  await until(() => t.types().includes('LOCK_SCREEN'));
  assert.deepEqual(allowlists(t), [0]);
  none(t);
  await t.close();
  await wait(3100);
  await unlock('t-b');
  t = await s.tablet('t-b');
  await until(() => allowlists(t).includes(1));
  none(t);
  await t.close();
});

test('unassigning keeps the tablet managed and allows reassignment', async () => {
  await addStudent('c');
  await addStudent('d');
  let t = await s.tablet('t-c');
  await assign('s-c', 't-c');
  await wait(200);
  t.got.length = 0;
  assert.equal((await unassign('s-c')).status, 200);
  await until(() => t.types().includes('SET_APP_CONFIG'));
  none(t);
  assert.ok(!JSON.stringify(t.got).includes('Student c'), 'old student details are replaced');
  assert.equal(await policyOf('t-c'), null);
  assert.equal((await assign('s-d', 't-c')).status, 200);
  assert.equal((await policyOf('t-c')).studentId, 's-d', 'the same policy is visible again');
  await t.close();

  await wait(3100);
  await unassign('s-d');
  await assign('s-c', 't-c');
  t = await s.tablet('t-c');
  await until(() => t.types().includes('SET_APP_CONFIG'));
  await wait(200);
  const names = t.got.filter((m) => m.type === 'SET_APP_CONFIG').map((m) => m.payload.config.student_name);
  assert.deepEqual(names, ['Student c'], 'only the latest student is delivered');
  assert.ok(allowlists(t).includes(1));
  none(t);
  await t.close();
});

test('a tablet that reconnects stays reachable', async () => {
  const first = await s.tablet('t-r');
  await wait(3100);
  const second = await s.tablet('t-r');
  await wait(300);
  const r = await s.post('/api/web/commands/send', { deviceId: 't-r', type: 'GET_DEVICE_INFO' }, admin);
  assert.equal(r.status, 200);
  await until(() => second.types().includes('GET_DEVICE_INFO'));
  assert.equal((await s.db.collection('devices').findOne({ deviceId: 't-r' })).connected, true);
  first.ws.terminate();
  await second.close();
});
