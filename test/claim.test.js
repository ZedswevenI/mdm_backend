import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, until } from './harness.js';
import { signingPublicKey } from '../src/device/crypto.js';
import { simTablet } from '../scripts/dev/sim-tablet.js';

let s, admin, key;
const student = (n) => s.db.collection('students').findOne({ enrollmentNumber: n });
const tablet = async (serialNumber) => {
  const t = simTablet(s.base, key);
  if (serialNumber) t.hardware.serialNumber = serialNumber;
  const { token } = (await s.post('/api/web/v2/enrollment/create', {}, admin)).body.data;
  assert.equal((await t.enroll(token)).status, 201);
  await t.login();
  return t;
};
const ask = (t, enrollmentNumber, confirm) => t.call('POST', '/student', { enrollmentNumber, ...(confirm && { confirm }) }, t.token);

before(async () => {
  s = await start();
  process.env.DEVICE_SIGNING_KEY = s.env.DEVICE_SIGNING_KEY;
  key = signingPublicKey();
  await s.addUser('admin');
  admin = await s.login('admin@test.local');
  await s.db.collection('policygroups').insertOne({ policyId: 'p', name: 'Class', batches: ['b'], isActive: true, isdeleted: false, isDefault: false, commands: [{ type: 'SET_APP_ALLOWLIST', payload: { apps: [{ packageName: 'com.example.learn' }] } }] });
  await s.db.collection('students').insertMany(
    ['TT-1', 'TT-2', 'TT-3', 'TT-4', 'TT-5', 'TT-6'].map((n) => ({ studentId: `id-${n}`, enrollmentNumber: n, name: `Student ${n}`, batchId: 'b', deviceId: null, isActive: true, tabAccessEnabled: true, isdeleted: false }))
  );
});
after(() => s?.stop());

test('typing the number shows the name first and assigns only after confirming', async () => {
  const t = await tablet();
  assert.equal((await ask(t, 'TT-999')).status, 404);
  const seen = await ask(t, ' tt-1 ');
  assert.deepEqual(seen.body.data, { name: 'Student TT-1', enrollmentNumber: 'TT-1', assigned: false });
  assert.equal((await student('TT-1')).deviceId, null);
  assert.equal((await ask(t, 'tt-1', true)).body.data.assigned, true);
  assert.equal((await student('TT-1')).deviceId, t.deviceId);
  const p = await t.policy();
  assert.equal(p.content.student.enrollmentNumber, 'TT-1');
  assert.deepEqual(p.content.classroom.packages, ['com.example.learn']);
  await until(() => s.db.collection('deviceactivitylogs').findOne({ deviceId: t.deviceId, activityType: 'STUDENT_MAPPED' }));
  assert.equal((await ask(t, 'TT-2', true)).status, 409, 'a tablet with a student cannot be changed on the tablet');
  assert.equal((await student('TT-2')).deviceId, null);
});

test('nobody can take over a student whose tablet is in use', async () => {
  const [mine, other] = [await tablet('SERIAL-A'), await tablet('SERIAL-B')];
  assert.equal((await ask(mine, 'TT-2', true)).status, 200);
  for (const confirm of [false, true]) assert.equal((await ask(other, 'TT-2', confirm)).body.code, 'OTHER_TABLET');
  assert.equal((await student('TT-2')).deviceId, mine.deviceId);
  const again = await tablet('SERIAL-A');
  const before = await s.db.collection('devices').findOne({ deviceId: mine.deviceId });
  assert.equal(before.isdeleted, true, 'the entry from before the reset leaves the list');
  assert.equal((await student('TT-2')).deviceId, null);
  assert.equal((await s.db.collection('devices').findOne({ deviceId: other.deviceId })).isdeleted, false);
  assert.notEqual((await mine.login()).status, 200);
  assert.equal((await ask(again, 'TT-2', true)).status, 200, 'the same tablet after a reset');
  assert.equal((await student('TT-2')).deviceId, again.deviceId);
});

test('a tablet belongs to its student, also after a reset, until staff release it', async () => {
  await s.db.collection('students').insertMany(['TT-7', 'TT-8'].map((n) => ({ studentId: `id-${n}`, enrollmentNumber: n, name: n, batchId: 'b', deviceId: null, isActive: true, tabAccessEnabled: true, isdeleted: false })));
  await ask(await tablet('SERIAL-M'), 'TT-7', true);
  const again = await tablet('SERIAL-M');
  for (const confirm of [false, true]) assert.equal((await ask(again, 'TT-8', confirm)).body.code, 'OTHER_STUDENT');
  assert.equal((await student('TT-8')).deviceId, null);
  const twice = await tablet('SERIAL-M');
  assert.equal((await ask(twice, 'TT-8', true)).body.code, 'OTHER_STUDENT', 'also when it was reset twice without a student in between');
  assert.equal((await ask(twice, 'TT-7', true)).status, 200);
  assert.equal((await s.post('/api/web/students/unassign-device', { studentId: 'id-TT-7' }, admin)).status, 200);
  assert.equal((await ask(twice, 'TT-8', true)).status, 200, 'released by staff');
  const third = await tablet('SERIAL-M');
  assert.equal((await s.post('/api/web/students/assign-device', { studentId: 'id-TT-7', deviceId: third.deviceId }, admin)).status, 200, 'staff may give it to anybody');
});

test('a student moves from an old tablet, unless that one is online', async () => {
  await s.db.collection('devices').insertMany(['old-on', 'old-off', 'old-other'].map((deviceId) => ({ deviceId, connected: true, isdeleted: false, ...(deviceId === 'old-other' && { serialNumber: 'ANOTHER-SERIAL' }) })));
  const online = await s.tablet('old-on');
  await s.db.collection('students').updateOne({ enrollmentNumber: 'TT-3' }, { $set: { deviceId: 'old-on' } });
  await s.db.collection('students').updateOne({ enrollmentNumber: 'TT-4' }, { $set: { deviceId: 'old-off' } });
  const t = await tablet('SERIAL-MOVE');
  assert.equal((await ask(t, 'TT-3', true)).body.code, 'OTHER_TABLET');
  await s.db.collection('students').updateOne({ enrollmentNumber: 'TT-6' }, { $set: { deviceId: 'old-other' } });
  assert.equal((await ask(t, 'TT-6', true)).body.code, 'OTHER_TABLET', 'certainly another tablet: only the office may move the student');
  await s.db.collection('students').updateOne({ enrollmentNumber: 'TT-6' }, { $set: { deviceId: null } });
  assert.equal((await ask(t, 'TT-4', true)).status, 200);
  assert.equal((await student('TT-4')).deviceId, t.deviceId);
  await online.close();
});

test('only an entry that is offline and has a real serial number is replaced', async () => {
  await s.db.collection('devices').insertMany([['on', 'SERIAL-X', true], ['off', 'SERIAL-X', false], ['none', '', false], ['odd', 'unknown', false]].map(([deviceId, serialNumber, connected]) => ({ deviceId, serialNumber, connected, manufacturer: 'Simulator', model: 'SIM-2', isdeleted: false })));
  await s.db.collection('devices').insertOne({ deviceId: 'other-model', serialNumber: 'SERIAL-X', manufacturer: 'Another', model: 'X', connected: false, isdeleted: false });
  const online = await s.tablet('on');
  await s.db.collection('devices').updateOne({ deviceId: 'on' }, { $set: { serialNumber: 'SERIAL-X', manufacturer: 'Simulator', model: 'SIM-2' } });
  await tablet('SERIAL-X');
  await tablet('unknown');
  await tablet();
  const left = await s.db.collection('devices').find({ deviceId: { $in: ['on', 'off', 'none', 'odd', 'other-model'] }, isdeleted: false }).toArray();
  assert.deepEqual(left.map((d) => d.deviceId).sort(), ['none', 'odd', 'on', 'other-model']);
  await online.close();
});

test('a tablet that sends its serial number later is recognised then', async () => {
  await s.db.collection('students').insertOne({ studentId: 'id-TT-9', enrollmentNumber: 'TT-9', name: 'TT-9', batchId: 'b', deviceId: 'was-9', isActive: true, tabAccessEnabled: true, isdeleted: false });
  await s.db.collection('devices').insertOne({ deviceId: 'was-9', serialNumber: 'SER-NINE', manufacturer: 'Simulator', model: 'SIM-2', connected: true, isdeleted: false });
  const t = await tablet();
  assert.equal((await t.report({ serialNumber: 'SER-NINE' })).status, 200);
  assert.equal((await s.db.collection('devices').findOne({ deviceId: 'was-9' })).isdeleted, true, 'also with a flag left over from an old connection');
  assert.equal((await ask(t, 'TT-1', true)).body.code, 'OTHER_STUDENT');
  assert.equal((await ask(t, 'TT-9', true)).status, 200);
});

test('one student has one tablet; staff release it first', async () => {
  await s.db.collection('students').insertOne({ studentId: 'id-TT-10', enrollmentNumber: 'TT-10', name: 'TT-10', batchId: 'b', deviceId: null, isActive: true, tabAccessEnabled: true, isdeleted: false });
  const [a, b] = [await tablet('SER-TEN-A'), await tablet('SER-TEN-B')];
  const give = (t) => s.post('/api/web/students/assign-device', { studentId: 'id-TT-10', deviceId: t.deviceId }, admin);
  assert.equal((await give(a)).status, 200);
  assert.equal((await give(b)).status, 409);
  assert.equal((await student('TT-10')).deviceId, a.deviceId);
  await s.post('/api/web/students/unassign-device', { studentId: 'id-TT-10' }, admin);
  assert.equal((await give(b)).status, 200);
});

test('blocked, unknown and simultaneous requests', async () => {
  await s.db.collection('students').updateOne({ enrollmentNumber: 'TT-5' }, { $set: { tabAccessEnabled: false } });
  const [a, b] = [await tablet(), await tablet()];
  assert.equal((await ask(a, 'TT-5', true)).body.code, 'ACCESS_OFF');
  assert.equal((await a.call('POST', '/student', { enrollmentNumber: 'TT-6' })).status, 401, 'only a tablet that proved who it is');
  assert.equal((await ask(a, { $ne: null })).status, 422);
  const both = (await Promise.all([ask(a, 'TT-6', true), ask(b, 'TT-6', true)])).map((r) => r.status).sort();
  assert.deepEqual(both, [200, 409]);
});

test('names cannot be collected by trying numbers', async () => {
  const t = await tablet();
  const statuses = [];
  for (let i = 0; i < 25; i++) statuses.push((await ask(t, 'TT-1')).status);
  assert.equal(statuses.filter((x) => x !== 429).length, 20);
});
