import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { start, until, wait } from './harness.js';
import { CODE_WINDOW_MS, recoveryCode, signingPublicKey } from '../src/device/crypto.js';
import { signerOf } from '../src/device/apk.js';
import { simTablet } from '../scripts/dev/sim-tablet.js';

let s, admin, operator, key;
const V2 = '/api/web/v2';
const EXAM_APP = 'com.example.exam';
const HOUR = 3600000;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const code = async (more = {}) => (await s.post(`${V2}/enrollment/create`, more, admin)).body.data.token;
const joined = async (more) => {
  const t = simTablet(s.base, key);
  assert.equal((await t.enroll(await code(more))).status, 201);
  await t.login();
  return t;
};
const send = (deviceId, type, payload) => s.post('/api/web/commands/send', { deviceId, type, ...(payload && { payload }) }, admin);
const device = (deviceId) => s.db.collection('devices').findOne({ deviceId });
const refused = (url, headers) => new Promise((resolve) => new WebSocket(url, { headers }).on('open', () => resolve(false)).on('error', () => resolve(true)));

before(async () => {
  s = await start();
  process.env.DEVICE_SIGNING_KEY = s.env.DEVICE_SIGNING_KEY;
  key = signingPublicKey();
  await s.addUser('admin');
  await s.addUser('operator');
  [admin, operator] = [await s.login('admin@test.local'), await s.login('operator@test.local')];
  await s.db.collection('policygroups').insertOne({
    policyId: 'p-1', name: 'Class', batches: ['b-1'], isActive: true, isdeleted: false, isDefault: false,
    commands: [{ type: 'SET_APP_ALLOWLIST', payload: { apps: [{ packageName: 'com.example.learn', appUrl: '' }] } }, { type: 'SET_SCHEDULE', payload: { timeZone: 'Asia/Kolkata', periods: [{ days: [1], start: '09:00', end: '16:00' }], afterHoursApps: [] } }, { type: 'DISABLE_MDM_LAUNCHER', payload: {} }, { type: 'ENABLE_MDM_LAUNCHER', payload: {} }]
  });
  await s.db.collection('students').insertMany(['a', 'b'].map((n) => ({ studentId: `s-${n}`, enrollmentNumber: `E-${n}`, name: `Student ${n}`, batchId: 'b-1', deviceId: null, isActive: true, tabAccessEnabled: true, isdeleted: false })));
  await s.db.collection('whitelistedapps').insertMany([
    { appId: 'a-1', appName: 'Exam', packageName: EXAM_APP, appUrl: 'https://files.test/exam.apk', sha256: 'h'.repeat(43), signerSha256: 'c'.repeat(43), isdeleted: false },
    { appId: 'a-2', appName: 'Learn', packageName: 'com.example.learn', appUrl: 'https://files.test/learn.apk', sha256: null, isdeleted: false }
  ]);
});
after(() => s?.stop());

test('enrolment codes work once, expire and can be withdrawn', async () => {
  const c = await code();
  const first = simTablet(s.base, key);
  assert.equal((await first.enroll(c)).status, 201);
  assert.equal((await first.enroll(c)).body.data.deviceId, first.deviceId, 'a lost answer can be fetched again');
  assert.equal((await simTablet(s.base, key).enroll(c)).status, 410);
  assert.equal((await simTablet(s.base, key).enroll('AAAA-BBBB-CCCC')).status, 410);
  const old = await code();
  await s.db.collection('enrollmenttokens').updateOne({ uses: 0 }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await simTablet(s.base, key).enroll(old)).status, 410);
  const withdrawn = await code();
  await s.post(`${V2}/enrollment/revoke-all`, {}, admin);
  assert.equal((await simTablet(s.base, key).enroll(withdrawn)).status, 410);
  assert.equal((await s.post(`${V2}/enrollment/create`, {}, operator)).status, 403);
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.equal((await simTablet(s.base, key, rsa).enroll(await code())).status, 422, 'only P-256 keys');
});

test('one code cannot be used twice at the same moment', async () => {
  const c = await code();
  const results = await Promise.all(Array.from({ length: 6 }, () => simTablet(s.base, key).enroll(c)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
});

test('a tablet must prove its identity', async () => {
  const t = await joined();
  const thief = simTablet(s.base, key);
  assert.equal((await thief.login(t.deviceId)).status, 401);
  assert.equal((await thief.login('unknown')).status, 401);
  const { proof } = await t.login();
  assert.equal((await t.call('POST', '/token', proof)).status, 401, 'an answer cannot be replayed');
  for (const p of ['/policy', '/commands']) {
    assert.equal((await t.call('GET', p)).status, 401);
    assert.equal((await t.call('GET', p, null, admin.Authorization.slice(7))).status, 401, 'staff tokens are not tablet tokens');
  }
  assert.equal((await s.post('/api/web/devices/list', {}, { Authorization: `Bearer ${t.token}` })).status, 401, 'and the reverse');
  const url = `${s.base.replace('http', 'ws')}/ws/${t.deviceId}`;
  assert.equal(await refused(url), true, 'no token');
  const other = await joined();
  assert.equal(await refused(url, { Authorization: `Bearer ${other.token}` }), true, 'token of another tablet');
  assert.equal(await refused(url, { Authorization: `Bearer ${t.token}` }), false);
});

test('nobody can speak for a protected tablet through the old way in', async () => {
  const t = await joined();
  await t.connect();
  const ws = s.base.replace('http', 'ws');
  for (const path of [`${t.deviceId}/ws/x`, `${t.deviceId}/`, `x/ws/${t.deviceId}`, `${t.deviceId}%2Fws`]) assert.equal(await refused(`${ws}/ws/${path}`), true, path);
  assert.equal((await s.post('/api/mob/device/verify', { deviceId: t.deviceId })).status, 410);
  assert.equal((await s.post('/api/mob/student/verify', { deviceId: t.deviceId, enrollmentNumber: 'E-a' })).status, 410);
  assert.equal(t.ws.readyState, 1, 'the real tablet stays connected');
  t.ws.close();
});

test('nonsense from one phone does not keep other tablets out', async () => {
  const t = await joined();
  const junk = (i) => s.post('/api/v2/device/token', { deviceId: 'junk', nonce: `n${i}`, signature: 'x' });
  const answers = [];
  for (let i = 0; i < 320; i += 40) answers.push(...(await Promise.all(Array.from({ length: 40 }, (_, n) => junk(i + n)))));
  assert.ok(answers.some((r) => r.status === 429));
  await t.login();
  assert.ok((await t.policy()).version > 0);
});

test('without the switch, old tablets are refused', async () => {
  const strict = await start({ ALLOW_LEGACY_TABLETS: 'false' });
  try {
    assert.equal(await refused(`ws://127.0.0.1:${strict.port}/ws/some-id`), true);
    assert.equal((await strict.post('/api/mob/student/verify', { enrollmentNumber: 'x', deviceId: 'y' })).status, 410);
    assert.equal((await strict.post('/api/mob/device/verify', { deviceId: 'y' })).status, 410);
  } finally {
    await strict.stop();
  }
});

test('policy is signed, compiled from the class policy and only changes when needed', async () => {
  const t = await joined();
  const empty = await t.policy();
  assert.equal(empty.typ, 'mdm-policy');
  assert.equal(empty.aud, t.deviceId);
  assert.equal(empty.content.student, null);
  assert.equal((await t.policy()).version, empty.version, 'same content, same version');
  await t.connect();
  await s.post('/api/web/students/assign-device', { studentId: 's-a', deviceId: t.deviceId }, admin);
  await until(() => t.messages.some((m) => m.type === 'SYNC'));
  const p = await t.policy();
  assert.ok(p.version > empty.version);
  assert.deepEqual(p.content.classroom.packages, ['com.example.learn']);
  assert.equal(p.content.classroom.websites, undefined, 'there is no browser to open them');
  assert.equal(p.content.classroom.kiosk, true);
  assert.equal(p.content.classroom.studentPin, true, 'on unless the class policy switches it off');
  assert.equal(p.content.student.name, 'Student a');
  assert.deepEqual(p.content.releases, [], 'an unchecked file is never offered');
  assert.ok(!t.messages.some((m) => m.type !== 'SYNC'), 'no loose settings are sent');

  const status = async () => (await s.db.collection('devicepolicies').findOne({ deviceId: t.deviceId, isdeleted: false })).applyStatus;
  assert.equal(await status(), 'PENDING');
  await t.report({ version: p.version - 1 });
  assert.equal(await status(), 'PENDING', 'a report about an old version does not count');
  await t.report({ version: p.version, status: 'PARTIAL', controls: [{ key: 'usb.data', status: 'FAILED', reason: 'x' }] });
  assert.equal(await status(), 'PARTIAL');
  assert.equal((await device(t.deviceId)).compliance.controls[0].key, 'usb.data');

  await s.post('/api/ext/device/lock', { deviceId: t.deviceId, lockType: 'HARD_LOCK' }, { 'x-api-key': s.env.EXTERNAL_API_KEY });
  assert.equal((await t.policy()).content.lock.locked, true);
  await s.post('/api/ext/device/unlock', { deviceId: t.deviceId }, { 'x-api-key': s.env.EXTERNAL_API_KEY });
  assert.equal((await t.policy()).content.lock.locked, false);
  await s.post('/api/web/students/unassign-device', { studentId: 's-a' }, admin);
  const gone = await t.policy();
  assert.equal(gone.content.student, null);
  assert.ok(!JSON.stringify(gone).includes('Student a'));
  t.ws.close();
});

test('commands are signed, ordered, repeated until answered and expire', async () => {
  const t = await joined();
  const waiting = await send(t.deviceId, 'GET_DEVICE_INFO');
  assert.deepEqual([waiting.status, waiting.body.data.waitsMinutes], [200, 60], 'offline: kept for an hour, and staff are told');
  assert.equal((await send(t.deviceId, 'REQUEST_SCREENSHOT')).status, 503, 'nobody waits for a picture');
  await s.db.collection('commandlogs').updateOne({ deviceId: t.deviceId, type: 'REQUEST_SCREENSHOT' }, { $set: { expiresAt: new Date(0) } });
  await t.connect();
  let open = await t.commands();
  assert.deepEqual(open.map((c) => c.type), ['GET_DEVICE_INFO'], 'kept while offline');
  assert.equal(open[0].typ, 'mdm-command');
  assert.equal(open[0].aud, t.deviceId);
  assert.equal((await t.commands()).length, 1, 'sent again until answered');
  await send(t.deviceId, 'LOCK_SCREEN');
  await until(() => t.messages.some((m) => m.type === 'COMMAND'));
  open = await t.commands();
  assert.deepEqual(open.map((c) => c.seq), [1, 3]);
  open.forEach((c) => t.answer(c.jti));
  await until(async () => (await t.commands()).length === 0);
  await send(t.deviceId, 'REBOOT');
  await s.db.collection('commandlogs').updateOne({ deviceId: t.deviceId, type: 'REBOOT' }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await t.commands()).length, 0);
  const before = t.messages.length;
  assert.equal((await send(t.deviceId, 'DISABLE_MDM_LAUNCHER')).status, 409);
  await wait(200);
  assert.ok(t.messages.slice(before).every((m) => m.type === 'SYNC'), 'settings cannot be changed by command');
  t.ws.close();
});

test('exams reach the right tablets and can be cancelled', async () => {
  const t = await joined();
  await s.post('/api/web/students/assign-device', { studentId: 's-b', deviceId: t.deviceId }, admin);
  const create = (more, who = admin) => s.post(`${V2}/exams/create`, { title: 'Maths', batches: ['b-1'], packageName: EXAM_APP, startsAt: iso(HOUR), endsAt: iso(3 * HOUR), ...more }, who);
  assert.equal((await create({}, operator)).status, 403);
  assert.equal((await create({ packageName: 'com.example.learn' })).status, 422, 'file not checked');
  assert.equal((await create({ endsAt: iso(HOUR / 2) })).status, 422);
  assert.equal((await create({ endsAt: iso(14 * HOUR) })).status, 422);
  assert.equal((await create({ websites: ['x.com'] })).status, 422);
  const made = await create({ entryMinutes: 10 });
  assert.equal(made.status, 201);
  assert.equal((await create({ startsAt: iso(2 * HOUR), endsAt: iso(4 * HOUR) })).status, 409, 'overlap');
  const p = await t.policy();
  const [exam] = p.content.exams;
  assert.equal(exam.package, EXAM_APP);
  assert.equal(exam.startsAt - exam.opensAt, 10 * 60000);
  assert.deepEqual(p.content.releases.map((r) => r.package), [EXAM_APP]);
  await s.post(`${V2}/exams/cancel`, { examId: exam.id }, admin);
  assert.deepEqual((await t.policy()).content.exams, []);
});

test('recovery codes match the tablet and are recorded', async () => {
  const t = await joined();
  const ask = (purpose, who = admin) => s.post(`${V2}/recovery-code`, { deviceId: t.deviceId, purpose, reason: 'Tablet stuck' }, who);
  assert.equal((await ask('exam', operator)).status, 403);
  const r = await ask('exam');
  assert.equal(r.body.data.code, recoveryCode(t.secret, 'exam'));
  assert.notEqual(r.body.data.code, (await ask('maintenance')).body.data.code);
  assert.equal((await ask('pin')).body.data.code, recoveryCode(t.secret, 'pin'));
  assert.equal((await ask('anything')).status, 422);
  assert.equal(await s.db.collection('deviceactivitylogs').countDocuments({ activityType: 'RECOVERY_CODE_CREATED', deviceId: t.deviceId }), 3);
  assert.ok(!JSON.stringify((await s.post('/api/web/devices/view', { deviceId: t.deviceId }, admin)).body).includes(t.secret));
});

test('every request gives another staff code, also when two ask at once', async () => {
  const t = await joined();
  const ask = () => s.post(`${V2}/recovery-code`, { deviceId: t.deviceId, purpose: 'maintenance', reason: 'Tablet stuck' }, admin);
  // Not across the end of a quarter of an hour
  const left = CODE_WINDOW_MS - (Date.now() % CODE_WINDOW_MS);
  if (left < 5000) await wait(left + 100);
  const now = Date.now();
  const codes = (await Promise.all(Array.from({ length: 10 }, ask))).map((r) => r.body.data?.code);
  assert.deepEqual([...codes].sort(), Array.from({ length: 10 }, (_, n) => recoveryCode(t.secret, 'maintenance', now, n)).sort());
  assert.equal((await ask()).status, 429);
  await s.db.collection('devices').updateOne({ deviceId: t.deviceId }, { $inc: { 'staffCodes.maintenance.window': -1 } });
  assert.equal((await ask()).body.data.code, recoveryCode(t.secret, 'maintenance', now), 'starts again in the next quarter of an hour');
  // The same values are in the Android test
  assert.deepEqual([0, 1, 9].map((n) => recoveryCode(Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64url'), 'exam', 1798000000000, n)), ['16996299', '94909294', '65786027']);
});

test('an existing tablet record can be given an identity and keeps its student', async () => {
  await s.db.collection('devices').insertOne({ deviceId: 'old-1', isdeleted: false });
  await s.db.collection('students').insertOne({ studentId: 's-old', enrollmentNumber: 'E-old', name: 'Old', batchId: 'b-1', deviceId: 'old-1', isActive: true, tabAccessEnabled: true, isdeleted: false });
  const t = await joined({ deviceId: 'old-1' });
  assert.equal(t.deviceId, 'old-1');
  assert.equal((await t.policy()).content.student.name, 'Old');
  assert.equal(await refused(`${s.base.replace('http', 'ws')}/ws/old-1`), true, 'the old way in is closed for it');
});

test('editing a policy in the dashboard keeps settings it does not show', async () => {
  const edit = async (commands) => (await s.post('/api/web/policy/update', { policyId: 'p-1', commands }, admin)).body.data.policy.commands.map((c) => c.type);
  await edit([{ type: 'BLOCK_CAMERA', payload: {} }]);
  const after = await edit([{ type: 'ENABLE_WIFI', payload: {} }]);
  assert.ok(after.includes('BLOCK_CAMERA'));
  assert.ok(!after.includes('SET_SCHEDULE'), 'school hours are on the form, so leaving them out switches them off');
  const pin = async (type) => (await s.post('/api/web/policy/update', { policyId: 'p-1', commands: [{ type, payload: {} }] }, admin)).body.data.policy.commands.map((c) => c.type).filter((c) => c.endsWith('STUDENT_PIN'));
  assert.deepEqual(await pin('DISABLE_STUDENT_PIN'), ['DISABLE_STUDENT_PIN']);
  assert.deepEqual(await pin('ENABLE_STUDENT_PIN'), ['ENABLE_STUDENT_PIN'], 'the old setting does not win');
  assert.equal((await s.post('/api/web/policy/update', { policyId: 'p-1', commands: [{ type: 'SET_SCHEDULE', payload: { periods: 'bad' } }] }, admin)).status, 422);
});

test('an app can be refreshed for a class or everywhere, also on tablets that were offline', async () => {
  const inClass = await joined();
  const other = await joined();
  await s.db.collection('students').insertOne({ studentId: 's-r', enrollmentNumber: 'E-r', name: 'Student r', batchId: 'b-r', deviceId: null, isActive: true, tabAccessEnabled: true, isdeleted: false });
  await s.db.collection('policygroups').insertOne({ policyId: 'p-r', name: 'Refresh', batches: ['b-r'], isActive: true, isdeleted: false, isDefault: false, commands: [{ type: 'SET_APP_ALLOWLIST', payload: { apps: [{ packageName: 'com.example.learn' }] } }] });
  assert.equal((await s.post('/api/web/students/assign-device', { studentId: 's-r', deviceId: inClass.deviceId }, admin)).status, 200);
  const app = 'com.example.learn';
  const at = async (t) => (await t.policy()).content.refreshes?.find((r) => r.package === app)?.at;
  assert.equal(await at(inClass), undefined);
  const refresh = (body, who = admin) => s.post(`${V2}/apps/refresh`, body, who);
  assert.equal((await refresh({ packageName: app, allTablets: true }, operator)).status, 403);
  assert.equal((await refresh({ packageName: app })).status, 422, 'never everywhere by mistake');
  assert.equal((await refresh({ packageName: 'com.z7i.mdm', allTablets: true })).status, 422);
  assert.equal((await refresh({ packageName: app, batches: ['b-other'] })).status, 201);
  assert.equal(await at(inClass), undefined, 'another class');
  await refresh({ packageName: app, batches: ['b-r'] });
  const first = await at(inClass);
  assert.ok(first > 0);
  assert.equal(await at(other), undefined, 'a tablet without a student is not in the class');
  await wait(5);
  await refresh({ packageName: app, allTablets: true });
  assert.ok((await at(inClass)) > first, 'the newest request counts');
  assert.equal((await s.post(`${V2}/apps/options`, { appId: 'a-1', clearOnUpdate: true }, admin)).body.data.clearOnUpdate, true);
  assert.deepEqual((await inClass.policy()).content.examApps, []);
  const options = (await s.post(`${V2}/apps/options`, { appId: 'a-2', examApp: true }, admin)).body.data;
  assert.deepEqual([options.examApp, options.clearOnUpdate], [true, false], 'one option does not change the other');
  assert.deepEqual((await inClass.policy()).content.examApps, [app]);
  assert.equal((await s.post(`${V2}/apps/options`, { appId: 'a-2', examApp: true }, operator)).status, 403);
});

test('app files are only fetched from allowed hosts', async () => {
  for (const appUrl of ['http://files.test/a.apk', 'https://127.0.0.1/a.apk', 'https://169.254.169.254/latest']) {
    await s.db.collection('whitelistedapps').updateOne({ appId: 'a-2' }, { $set: { appUrl } });
    assert.equal((await s.post(`${V2}/apps/check`, { appId: 'a-2' }, admin)).status, 422, appUrl);
  }
});

test('a removed app can be added again, and another package starts unchecked', async () => {
  const api = (path, body) => s.post('/api/web/apps/' + path, body, admin);
  const made = (await api('create', { appName: 'Notes', packageName: 'com.test.notes' })).body.data;
  assert.equal((await api('delete', { appId: made.appId })).status, 200);
  const again = await api('create', { appName: 'Notes', packageName: 'com.test.notes' });
  assert.equal(again.status, 201);
  assert.notEqual(again.body.data.appId, made.appId);
  await s.db.collection('whitelistedapps').updateOne({ appId: again.body.data.appId }, { $set: { sha256: 'x', signerSha256: 'y', examApp: true } });
  const moved = (await api('update', { appId: again.body.data.appId, packageName: 'com.test.other' })).body.data;
  assert.deepEqual([moved.sha256, moved.signerSha256, moved.examApp], [null, null, false]);
});

test('the signer is read from an APK signing block', () => {
  const cert = Buffer.from('fake certificate');
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const len = (b) => Buffer.concat([u32(b.length), b]);
  const signed = Buffer.concat([len(Buffer.alloc(40)), len(len(cert)), len(Buffer.alloc(0))]);
  const value = len(len(len(signed)));
  const pair = (id, v) => Buffer.concat([u64(v.length + 4), u32(id), v]);
  const pairs = Buffer.concat([pair(0x42726577, Buffer.alloc(50)), pair(0x7109871a, value)]);
  const size = pairs.length + 24;
  const block = Buffer.concat([u64(size), pairs, u64(size), Buffer.from('APK Sig Block 42')]);
  const files = Buffer.alloc(100);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt32LE(files.length + block.length, 16);
  assert.equal(signerOf(Buffer.concat([files, block, eocd])), createHash('sha256').update(cert).digest('base64url'));
  assert.throws(() => signerOf(Buffer.alloc(500)));
});
