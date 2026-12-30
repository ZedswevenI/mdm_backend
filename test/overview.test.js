import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { start, until } from './harness.js';
import { signingPublicKey } from '../src/device/crypto.js';
import { openEnvelope, simTablet } from '../scripts/dev/sim-tablet.js';

let s, admin, operator, key, fresh, old;
const V2 = '/api/web/v2';
const DAY = 86400000;
const event = (deviceId, activityType, meta = {}, ago = 0, studentId = null) => ({ deviceId, studentId, activityType, meta, source: 'mobile', createdAt: new Date(Date.now() - ago) });
before(async () => {
  s = await start();
  process.env.DEVICE_SIGNING_KEY = s.env.DEVICE_SIGNING_KEY;
  key = signingPublicKey();
  await s.addUser('admin');
  await s.addUser('operator');
  [admin, operator] = [await s.login('admin@test.local'), await s.login('operator@test.local')];
  await s.db.collection('batches').insertMany(['A', 'B'].map((n) => ({ batchId: `b-${n}`, batchName: `Class ${n}`, isActive: true, isdeleted: false })));
  await s.db.collection('students').insertMany([['1', 'A'], ['2', 'A'], ['3', 'A'], ['4', 'B']].map(([n, b]) => ({ studentId: `s${n}`, enrollmentNumber: `100${n}`, name: `Student ${n}`, batchId: `b-${b}`, deviceId: n === '2' ? 'old-2' : null, isActive: true, tabAccessEnabled: true, isdeleted: false })));
  fresh = simTablet(s.base, key);
  await fresh.enroll((await s.post(`${V2}/enrollment/create`, {}, admin)).body.data.token);
  await fresh.login();
  await fresh.call('POST', '/student', { enrollmentNumber: '1001', confirm: true }, fresh.token);
  await fresh.connect();
  old = await s.tablet('old-2');
});
after(async () => {
  fresh?.ws?.close();
  await old?.close();
  await s?.stop();
});

test('the rollout page counts new, old and missing tablets for each class', async () => {
  await fresh.report({ version: (await fresh.policy()).version, controls: [{ key: 'kiosk', status: 'FAILED', reason: 'x' }], batteryLevel: 9 });
  await s.db.collection('devices').insertOne({ deviceId: 'gone', deviceName: 'Gone', isdeleted: false, lastSeen: new Date(Date.now() - 9 * DAY), registeredAt: new Date() });
  await s.db.collection('students').updateOne({ studentId: 's4' }, { $set: { deviceId: 'gone' } });
  await s.db.collection('deviceactivitylogs').insertOne(event(fresh.deviceId, 'INSTALL_FAILED', { packageName: 'com.x.app' }));
  // Left over from a tablet that was set up again: known, but not counted
  await s.db.collection('devices').insertOne({ deviceId: 'left-over', deviceName: 'Old entry', isdeleted: false, lastSeen: new Date(Date.now() - 30 * DAY), registeredAt: new Date(), publicKey: 'k' });
  assert.deepEqual((await fresh.policy()).content.student, { name: 'Student 1', enrollmentNumber: '1001', batch: 'Class A' }, 'what the lock screen shows');
  const shown = (await s.post('/api/web/devices/list', {}, operator)).body.data.devices;
  assert.deepEqual([fresh.deviceId, 'left-over'].map((id) => shown.find((d) => d.deviceId === id).student?.name ?? null), ['Student 1', null]);
  assert.ok(shown.every((d) => !('publicKey' in d) && !('compliance' in d)), 'only what the page shows');
  assert.deepEqual([fresh.deviceId, 'gone'].map((id) => shown.find((d) => d.deviceId === id).isVerified ?? false), [true, false]);
  const { data } = (await s.post(`${V2}/overview`, {}, operator)).body;
  const a = data.classes.find((c) => c.className === 'Class A');
  assert.deepEqual([a.students, a.newApp, a.oldApp, a.none, a.problems, a.online], [3, 1, 1, 1, 1, 2]);
  assert.deepEqual([data.totals.tablets, data.totals.newApp, data.totals.oldApp], [3, 1, 2]);
  const mine = data.attention.find((x) => x.deviceId === fresh.deviceId);
  assert.deepEqual(mine.problems.map((p) => p.kind), ['rule', 'install', 'battery']);
  assert.deepEqual(data.attention.find((x) => x.deviceId === 'gone').problems.map((p) => p.text), ['Offline for 9 days']);
});

test('the exam page follows each student', async () => {
  const state = async () => (await s.post(`${V2}/exams/monitor`, { batchId: 'b-A' }, operator)).body.data;
  const log = s.db.collection('deviceactivitylogs');
  assert.deepEqual((await state()).rows.map((r) => r.state).sort(), ['no tablet', 'not started', 'old app']);
  await log.insertMany([event(fresh.deviceId, 'EXAM_STARTED', { title: 'Physics', missing: 'usb' }, 5000), event(fresh.deviceId, 'EXAM_INTERRUPTED', {}, 4000)]);
  await fresh.report({ mode: 'EXAM' });
  let row = (await state()).rows.find((r) => r.studentId === 's1');
  assert.deepEqual([row.state, row.title, row.interruptions, row.missing, row.online], ['writing', 'Physics', 1, 'usb', true]);
  await fresh.report({ mode: 'CLASSROOM' });
  assert.equal((await state()).counts.left, 1, 'left without handing in');
  await log.insertOne(event(fresh.deviceId, 'EXAM_COMPLETED', { by: 'app' }));
  row = (await state()).rows.find((r) => r.studentId === 's1');
  assert.deepEqual([row.state, row.endedBy], ['finished', 'app']);
});

test('violations are counted for each student and app', async () => {
  const log = s.db.collection('deviceactivitylogs');
  await log.insertMany([...Array.from({ length: 3 }, () => event('old-2', 'POLICY_VIOLATION', { packageName: 'com.chat' }, 1000)), event('old-2', 'POLICY_VIOLATION', { packageName: 'com.chat' }, 10 * DAY), event('x', 'POLICY_VIOLATION', { packageName: 'com.chat' }, 1000, 's4')]);
  const ask = async (body) => (await s.post(`${V2}/violations`, body, admin)).body;
  assert.deepEqual((await ask({})).data.rows.map((r) => [r.studentId, r.app, r.count]), [['s2', 'com.chat', 3], ['s4', 'com.chat', 1]]);
  const stats = (await s.post('/api/web/analytics/system', {}, admin)).body.data;
  assert.deepEqual([stats.activity.securityEvents, stats.devices.total], [4, 3], 'the dashboard shows the same, without old entries');
  assert.equal((await ask({ batchId: 'b-B' })).data.total, 1);
  assert.equal((await ask({ from: new Date(Date.now() - 20 * DAY).toISOString() })).data.rows[0].count, 4);
  assert.equal((await s.post(`${V2}/violations`, { from: new Date(Date.now() - 90 * DAY).toISOString() }, admin)).status, 422);
});

test('activity without a name belongs to whoever had the tablet then', async () => {
  const log = s.db.collection('deviceactivitylogs');
  await s.db.collection('devices').insertOne({ deviceId: 'swap', deviceName: 'Swap', isdeleted: false, lastSeen: new Date() });
  await s.db.collection('students').insertOne({ studentId: 'new-owner', enrollmentNumber: '77', name: 'New Owner', batchId: 'b-S', deviceId: 'swap', deviceAssignedAt: new Date(Date.now() - 2 * DAY), isActive: true, isdeleted: false });
  await log.insertMany([event('swap', 'POLICY_VIOLATION', { packageName: 'com.chat' }, 3 * DAY), event('swap', 'POLICY_VIOLATION', { packageName: 'com.chat' }, DAY), event('swap', 'POLICY_VIOLATION', { packageName: 'com.chat' }, 1000)]);
  const list = (await s.post('/api/web/devices/activity-log', { deviceId: 'swap' }, operator)).body.data.logs;
  assert.deepEqual(list.map((l) => l.studentId), ['new-owner', 'new-owner', null]);
  const rows = (await s.post(`${V2}/violations`, { batchId: 'b-S' }, admin)).body.data.rows;
  assert.deepEqual(rows.map((r) => [r.name, r.count]), [['New Owner', 2]], 'not blamed for the student before');
  // From now on the name is written down at once
  const connected = await until(() => log.findOne({ deviceId: 'old-2', activityType: 'DEVICE_CONNECTED' }));
  assert.equal(connected.studentId, 's2');
});

test('a class can be locked, unlocked and sent a message', async () => {
  const act = (body, who = admin) => s.post(`${V2}/classes/action`, { batchId: 'b-A', ...body }, who);
  assert.equal((await act({ action: 'LOCK' }, operator)).status, 403);
  assert.equal((await act({ action: 'MESSAGE', message: ' ' })).status, 422);
  fresh.messages.length = 0;
  assert.deepEqual((await act({ action: 'MESSAGE', message: 'Exam in 10 minutes' })).body.data, { tablets: 2, done: 1, offline: 0, oldApp: 1, skipped: 0 });
  const sent = await until(() => fresh.messages.find((m) => m.type === 'COMMAND'));
  const command = openEnvelope(sent.envelope, key);
  assert.deepEqual([command.type, command.args.text], ['MESSAGE', 'Exam in 10 minutes']);
  assert.equal((await act({ action: 'LOCK' })).body.data.done, 2);
  assert.equal((await fresh.policy()).content.lock.locked, true);
  await s.db.collection('devices').updateOne({ deviceId: 'old-2' }, { $set: { lockedBy: 'student-access' } });
  assert.deepEqual((await act({ action: 'UNLOCK' })).body.data, { tablets: 2, done: 1, offline: 0, oldApp: 0, skipped: 1 });
  assert.equal((await fresh.policy()).content.lock.locked, false);
  assert.equal((await s.db.collection('devices').findOne({ deviceId: 'old-2' })).lockStatus, 'HARD_LOCK', 'a student whose access is off stays locked');
  const direct = (deviceId, text) => s.post('/api/web/commands/send', { deviceId, type: 'MESSAGE', payload: { text } }, admin);
  assert.equal((await direct(fresh.deviceId, 'Hello')).status, 200);
  assert.equal((await direct(fresh.deviceId, 'x'.repeat(301))).status, 422);
  assert.equal((await direct('old-2', 'Hello')).status, 409);
  const entry = await until(() => s.db.collection('stafflogs').findOne({ action: 'CLASS_ACTION', 'details.action': 'LOCK', result: 'done' }));
  assert.equal(entry.details.batchId, 'b-A');
});

test('old history is deleted in steps, new history stays', async () => {
  const log = s.db.collection('deviceactivitylogs');
  await log.insertMany(Array.from({ length: 30 }, (_, i) => event('h', 'SCREEN_ON', {}, (i < 20 ? 100 : 80) * DAY)));
  // In a process of its own, as in the server
  const run = (code, env = {}) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import mongoose from 'mongoose'; await mongoose.connect(process.env.MONGO_URI); const { deleteOldHistory, isNight } = await import('./src/helpers/historyCleanup.js'); console.log('=' + JSON.stringify(${code})); process.exit(0)`], { cwd: new URL('..', import.meta.url), env: { ...s.env, ...env }, encoding: 'utf8' });
    return JSON.parse(r.stdout.match(/^=(.*)$/m)?.[1] ?? JSON.stringify(r.stderr));
  };
  for (const HISTORY_DAYS of [undefined, '', '0', 'x']) assert.equal(run('await deleteOldHistory(() => true, 1)', { HISTORY_DAYS }), 0, 'everything is kept unless a number is set');
  assert.equal(run('await deleteOldHistory(() => false)', { HISTORY_DAYS: '90' }), 0, 'only at night');
  assert.equal(run('await deleteOldHistory(() => true, 1)', { HISTORY_DAYS: '90' }), 20);
  assert.equal(await log.countDocuments({ deviceId: 'h' }), 10);
  assert.deepEqual(run('[0, 1, 4, 5, 14].map(isNight)'), [false, true, true, false, false]);
});
