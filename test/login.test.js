import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import WebSocket from 'ws';
import { PASSWORD, start, until } from './harness.js';
import { codeAt, fromBase32, matchingStep, toBase32 } from '../src/helpers/totp.js';

let s, root, admin, operator;
const step = () => Math.floor(Date.now() / 30_000);
const signIn = (email, code) => s.post('/api/web/auth/login', { email, password: PASSWORD, ...(code && { code }) });
const bearer = (r) => ({ Authorization: `Bearer ${r.body.data.accessToken}` });
const log = (filter) => until(() => s.db.collection('stafflogs').findOne(filter));
/** Switches login codes on and returns the secret, the spare codes and the new session. */
const switchOn = async (session) => {
  const { secret } = (await s.post('/api/web/auth/mfa/setup', { password: PASSWORD }, session)).body.data;
  const r = await s.post('/api/web/auth/mfa/enable', { code: codeAt(secret, step() - 1) }, session);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { secret, spare: r.body.data.recoveryCodes, session: bearer(r) };
};
before(async () => {
  s = await start({ MFA_REQUIRED: 'true' });
  await s.addUser('admin');
  await s.addUser('operator');
  root = await s.login('root@test.local');
  admin = await s.login('admin@test.local');
  operator = await s.login('operator@test.local');
});
after(() => s?.stop());

test('the codes are those of the standard', () => {
  // RFC 6238, appendix B, last six digits
  const secret = toBase32(Buffer.from('12345678901234567890'));
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) assert.equal(codeAt(secret, Math.floor(seconds / 30)), code);
  assert.equal(fromBase32(secret).toString(), '12345678901234567890');
  assert.equal(matchingStep(secret, '287082', 89_000), 1);
  assert.equal(matchingStep(secret, '287082', 120_000), null);
});

test('an administrator without login codes can only set them up', async () => {
  const r = await signIn('admin@test.local');
  assert.equal(r.body.data.codeSetupNeeded, true);
  for (const path of ['/api/web/devices/list', '/api/web/users/list', '/api/web/v2/exams/list', '/api/web/staff-log/list']) {
    const refused = await s.post(path, {}, admin);
    assert.equal(refused.status, 403, path);
    assert.equal(refused.body.code, 'MFA_SETUP_REQUIRED', path);
  }
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws/admin-monitor?token=${admin.Authorization.slice(7)}`);
  assert.equal(await new Promise((r) => ws.once('close', r)), 1008);
  assert.equal((await s.post('/api/web/auth/profile', {}, admin)).status, 200);
  assert.equal((await s.post('/api/web/devices/list', {}, operator)).status, 200, 'operators may go without');
});

test('with login codes the password alone is not enough', async () => {
  assert.equal((await s.post('/api/web/auth/mfa/setup', { password: 'wrong' }, admin)).status, 400);
  const { secret, spare, session } = await switchOn(admin);
  assert.equal((await s.post('/api/web/devices/list', {}, session)).status, 200);

  const half = await signIn('admin@test.local');
  assert.deepEqual(half.body.data, { codeNeeded: true });
  assert.equal((await signIn('admin@test.local', '000000')).status, 401);
  const code = codeAt(secret, step());
  const full = await signIn('admin@test.local', code);
  assert.equal(full.status, 200);
  assert.equal((await s.post('/api/web/devices/list', {}, bearer(full))).status, 200);
  assert.equal((await signIn('admin@test.local', code)).status, 401, 'each code works once');

  assert.equal((await signIn('admin@test.local', spare[0].toUpperCase())).status, 200);
  assert.equal((await signIn('admin@test.local', spare[0])).status, 401, 'each spare code works once');

  const both = await Promise.all([signIn('admin@test.local', spare[1]), signIn('admin@test.local', spare[1])]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 401], 'also when it is sent twice at the same time');

  // Neither the lists nor the database give the secret away
  const lists = JSON.stringify([(await s.post('/api/web/users/list', {}, session)).body, (await s.post('/api/web/auth/profile', {}, session)).body]);
  const stored = JSON.stringify(await s.db.collection('users').findOne({ userId: 'u-admin' }));
  assert.ok(!/"mfa"/.test(lists) && !stored.includes(secret) && !spare.some((c) => stored.includes(c)));
});

test('switching on ends sessions that began with the password alone', async () => {
  await s.addUser('admin', 'eva');
  const old = await s.login('eva@test.local');
  await new Promise((r) => setTimeout(r, 1100));
  const { session } = await switchOn(old);
  assert.equal((await s.post('/api/web/auth/profile', {}, old)).status, 401);
  assert.equal((await s.post('/api/web/auth/profile', {}, session)).status, 200);
});

test('guessing codes is stopped for the account, wherever the tries come from', async () => {
  await s.addUser('admin', 'gus');
  const { secret } = await switchOn(await s.login('gus@test.local'));
  await s.db.collection('users').updateOne({ userId: 'u-gus' }, { $set: { 'mfa.failures': 9 } });
  assert.equal((await signIn('gus@test.local', '000000')).status, 401);
  assert.equal((await signIn('gus@test.local', codeAt(secret, step()))).status, 429, 'the right code comes too late');
  await s.db.collection('users').updateOne({ userId: 'u-gus' }, { $set: { 'mfa.blockedUntil': new Date(Date.now() - 1) } });
  assert.equal((await signIn('gus@test.local', codeAt(secret, step()))).status, 200, 'and works again after the wait');
});

test('a lost phone: another administrator resets it, or the server does', async () => {
  const chief = (await switchOn(root)).session;
  await s.addUser('admin', 'leo');
  const leo = (await switchOn(await s.login('leo@test.local'))).session;
  assert.equal((await s.post('/api/web/users/reset-mfa', { userId: 'u-leo' }, operator)).status, 403);
  const { userId } = await s.db.collection('users').findOne({ email: 'root@test.local' });
  assert.equal((await s.post('/api/web/users/reset-mfa', { userId }, leo)).status, 403, 'not a super admin');
  assert.equal((await s.post('/api/web/users/reset-mfa', { userId: 'u-leo' }, leo)).status, 400, 'not oneself');
  assert.equal((await s.post('/api/web/users/reset-mfa', { userId: 'u-leo' }, chief)).status, 200);
  assert.equal((await signIn('leo@test.local')).body.data.codeSetupNeeded, true);
  await switchOn(await s.login('leo@test.local'));
  const run = spawnSync(process.execPath, ['scripts/reset-login-code.js', 'leo@test.local'], { cwd: new URL('..', import.meta.url), env: s.env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal((await signIn('leo@test.local')).body.data.codeSetupNeeded, true);
});

test('staff actions are recorded, without secrets, and only administrators read them', async () => {
  await s.addUser('admin', 'kim');
  const { session: kim, spare } = await switchOn(await s.login('kim@test.local'));
  await s.post('/api/web/users/create', { full_name: 'New Person', email: 'new@test.local', phone: '9999999999', password: 'Secret-first-password', role: 'operator' }, kim);
  await s.post('/api/web/v2/enrollment/create', { label: 'x' }, operator);
  await signIn('kim@test.local', '000000');
  const created = await log({ action: 'USER_CREATED', userId: 'u-kim' });
  assert.equal(created.result, 'done');
  assert.equal(created.details.email, 'new@test.local');
  assert.equal((await log({ action: 'ENROLMENT_CODE_CREATED', userId: 'u-operator' })).result, 'refused');
  assert.equal((await log({ action: 'LOGIN', userId: 'u-kim', result: 'refused' })).details.reason, 'wrong login code');
  const all = JSON.stringify(await s.db.collection('stafflogs').find().toArray());
  assert.ok(![PASSWORD, 'Secret-first-password', ...spare].some((x) => all.includes(x)));
  assert.equal(await s.db.collection('stafflogs').countDocuments({ action: { $exists: false } }), 0);

  const r = await s.post('/api/web/staff-log/list', { userId: 'u-kim', action: 'USER_CREATED' }, kim);
  assert.equal(r.body.data.total, 1);
  assert.equal(r.body.data.entries[0].name, 'kim');
  assert.equal((await s.post('/api/web/staff-log/list', {}, operator)).status, 403);
  assert.equal((await s.post('/api/web/staff-log/list', { userId: { $ne: '' } }, kim)).status, 422);
  // Reading is not an action
  assert.equal(await s.db.collection('stafflogs').countDocuments({ action: /LIST/ }), 0);
});
