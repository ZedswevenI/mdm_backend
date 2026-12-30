import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { PASSWORD, start, until } from './harness.js';

let s, ims, list, admin, root;
const NEW = 'Another-password-456';
before(async () => {
  list = [];
  ims = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d)).on('end', () => {
      const no = JSON.parse(b).admissionNo;
      const data = req.url.endsWith('/list') ? list : { admissionNo: no, name: no, status: 'ACTIVE', isTabletBlocked: false, batch: { batchId: 'b1', batchName: 'B1' } };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success: true, data }));
    });
  });
  await new Promise((r) => ims.listen(0, '127.0.0.1', r));
  s = await start({ IMS_API_URL: `http://127.0.0.1:${ims.address().port}` });
  await s.addUser('admin');
  admin = await s.login('admin@test.local');
  root = await s.login('root@test.local');
});
after(async () => {
  ims?.close();
  await s?.stop();
});

test('changing a password ends older sessions', async () => {
  await s.addUser('operator', 'pat');
  const old = await s.login('pat@test.local');
  await new Promise((r) => setTimeout(r, 1100));
  const r = await s.post('/api/web/auth/change-password', { currentPassword: PASSWORD, newPassword: NEW }, old);
  assert.equal(r.status, 200);
  assert.equal((await s.post('/api/web/auth/profile', {}, old)).status, 401);
  assert.equal((await s.post('/api/web/auth/profile', {}, { Authorization: `Bearer ${r.body.data.accessToken}` })).status, 200);
});

test('refresh works with the login cookie', async () => {
  const res = await fetch(`${s.base}/api/web/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.local', password: PASSWORD }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  assert.equal((await s.post('/api/web/auth/refresh', {}, { Cookie: cookie })).status, 200);
});

test('deactivating a user closes their live monitor', async () => {
  const { userId } = await s.addUser('operator', 'mon');
  const token = (await s.login('mon@test.local')).Authorization.slice(7);
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws/admin-monitor?token=${token}`);
  await new Promise((r) => ws.once('message', r));
  const closed = new Promise((r) => ws.once('close', () => r(true)));
  await s.post('/api/web/users/toggle', { userId, isActive: false }, root);
  assert.equal(await Promise.race([closed, new Promise((r) => setTimeout(() => r(false), 2000))]), true);
});

test('student sync refuses an empty or much smaller list', async () => {
  const sync = (more) => s.post('/api/web/students/sync', { ...more }, admin);
  list = Array.from({ length: 40 }, (_, i) => `N${i}`);
  assert.equal((await sync()).status, 200);
  const active = () => s.db.collection('students').countDocuments({ isActive: true });
  const full = list;
  list = [];
  assert.equal((await sync({ confirmLargeChange: true })).status, 409);
  list = full.slice(0, 10);
  assert.equal((await sync()).status, 409);
  assert.equal(await active(), 40);
  assert.equal((await sync({ confirmLargeChange: true })).status, 200);
  assert.equal(await active(), 10);
  list = full;
  await sync();
  assert.equal(await active(), 40, 'returning students are active again');
});

test('the standard wallpaper is on every server, whatever folder it uses', async () => {
  const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'mdm-pictures-'));
  const other = await start({ UPLOADS_PATH: uploads });
  try {
    await other.addUser('admin');
    const list = async () => (await other.post('/api/web/wallpaper/list', {}, await other.login('admin@test.local'))).body.data.wallpapers;
    const [picture, ...more] = await until(async () => ((await list()).length ? list() : null));
    assert.equal(more.length, 0, 'only this one');
    const r = await fetch(`${other.base}/uploads/wallpapers/${picture.filename}`);
    assert.equal(r.status, 200);
    assert.equal((await r.arrayBuffer()).byteLength, 66156);
  } finally {
    await other.stop();
    fs.rmSync(uploads, { recursive: true, force: true });
  }
});

test('only real, small images can be uploaded', async () => {
  const send = (bytes, type, name) => {
    const f = new FormData();
    f.append('wallpaper', new Blob([bytes], { type }), name);
    return fetch(`${s.base}/api/web/wallpaper/upload`, { method: 'POST', headers: admin, body: f });
  };
  assert.equal((await send('<script>1</script>', 'image/png', 'x.html')).status, 400);
  assert.equal((await send(new Uint8Array(3 * 1024 * 1024), 'image/png', 'big.png')).status, 400);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const ok = await send(png, 'image/png', 'evil.html');
  assert.equal(ok.status, 201);
  const { filename } = (await ok.json()).data;
  assert.match(filename, /\.png$/);
  const served = await fetch(`${s.base}/uploads/wallpapers/${filename}`);
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(served.headers.get('x-powered-by'), null);
  // Not while a policy shows it: the tablets would ask for a picture that is gone
  await s.db.collection('policygroups').insertOne({ policyId: 'wp', name: 'Class 11', batches: [], isActive: true, isdeleted: false, commands: [{ type: 'SET_WALLPAPER', payload: { url: `https://x.test/uploads/wallpapers/${filename}` } }] });
  const refused = await s.post('/api/web/wallpaper/delete', { filename }, admin);
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /Class 11/);
  await s.db.collection('policygroups').deleteOne({ policyId: 'wp' });
  assert.equal((await s.post('/api/web/wallpaper/delete', { filename }, admin)).status, 200);
  assert.ok(!fs.existsSync(new URL(`../uploads/wallpapers/${filename}`, import.meta.url)));
});
