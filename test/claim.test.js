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
  const [mine, other] = [await tablet('SER-A'), await tablet('SER-B')];
  assert.equal((await ask(mine, 'TT-2', true)).status, 200);
  for (const confirm of [false, true]) assert.equal((await ask(other, 'TT-2', confirm)).body.code, 'OTHER_TABLET');
  assert.equal((await student('TT-2')).deviceId, mine.deviceId);
  const again = await tablet('SER-A');
  const before = await s.db.collection('devices').findOne({ deviceId: mine.deviceId });
  assert.equal(before.isdeleted, true, 'the entry from before the reset leaves the list');
  assert.equal((await student('TT-2')).deviceId, null);
  assert.equal((await s.db.collection('devices').findOne({ deviceId: other.deviceId })).isdeleted, false);
  assert.notEqual((await mine.login()).status, 200);
  assert.equal((await ask(again, 'TT-2', true)).status, 200, 'the same tablet after a reset');
  assert.equal((await student('TT-2')).deviceId, again.deviceId);
});

test('a student moves from an old tablet, unless that one is online', async () => {
  await s.db.collection('devices').insertMany([['old-on', true], ['old-off', false]].map(([deviceId, connected]) => ({ deviceId, connected, isdeleted: false })));
  await s.db.collection('students').updateOne({ enrollmentNumber: 'TT-3' }, { $set: { deviceId: 'old-on' } });
  await s.db.collection('students').updateOne({ enrollmentNumber: 'TT-4' }, { $set: { deviceId: 'old-off' } });
  const t = await tablet();
  assert.equal((await ask(t, 'TT-3', true)).body.code, 'OTHER_TABLET');
  assert.equal((await ask(t, 'TT-4', true)).status, 200);
  assert.equal((await student('TT-4')).deviceId, t.deviceId);
});

test('only an entry that is offline and has a real serial number is replaced', async () => {
  await s.db.collection('devices').insertMany([['on', 'SER-X', true], ['off', 'SER-X', false], ['none', '', false], ['odd', 'unknown', false]].map(([deviceId, serialNumber, connected]) => ({ deviceId, serialNumber, connected, isdeleted: false })));
  await tablet('SER-X');
  await tablet('unknown');
  await tablet();
  const left = await s.db.collection('devices').find({ deviceId: { $in: ['on', 'off', 'none', 'odd'] }, isdeleted: false }).toArray();
  assert.deepEqual(left.map((d) => d.deviceId).sort(), ['none', 'odd', 'on']);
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
