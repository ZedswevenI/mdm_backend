// Runs the Android app's own code (on this computer, with a simulated Android) against the real server.
import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { start } from './harness.js';
import { signEnvelope, signingPublicKey } from '../src/device/crypto.js';

const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'mdm-e2e-'));
const s = await start({ UPLOADS_PATH: uploads });
process.env.DEVICE_SIGNING_KEY = s.env.DEVICE_SIGNING_KEY;
await s.addUser('admin');
const admin = await s.login('admin@test.local');
const KEY = { 'x-api-key': s.env.EXTERNAL_API_KEY };
const V2 = '/api/web/v2';
await s.db.collection('policygroups').insertOne({ policyId: 'p', name: 'Class', batches: ['b'], isActive: true, isdeleted: false, isDefault: false, commands: [{ type: 'SET_APP_ALLOWLIST', payload: { apps: [{ packageName: 'com.example.learn' }] } }] });
await s.db.collection('students').insertOne({ studentId: 's', enrollmentNumber: '260101', name: 'Asha', batchId: 'b', deviceId: null, isActive: true, tabAccessEnabled: true, isdeleted: false });
await s.db.collection('whitelistedapps').insertOne({ appId: 'x', appName: 'Exam', packageName: 'com.example.exam', appUrl: 'https://files.invalid/exam.apk', sha256: null, signerSha256: 'c', isdeleted: false });
const ok = (r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body.data ?? {}; };
let examId;
const steps = {
  assign: ({ deviceId }) => s.post('/api/web/students/assign-device', { studentId: 's', deviceId }, admin).then(ok),
  command: ({ deviceId, type }) => s.post('/api/web/commands/send', { deviceId, type }, admin).then(ok),
  message: ({ deviceId }) => s.post('/api/web/commands/send', { deviceId, type: 'MESSAGE', payload: { text: 'Exam in 10 minutes' } }, admin).then(ok),
  lock: ({ deviceId }) => s.post('/api/ext/device/lock', { deviceId, lockType: 'HARD_LOCK' }, KEY).then(ok),
  unlock: ({ deviceId }) => s.post('/api/ext/device/unlock', { deviceId }, KEY).then(ok),
  code: ({ deviceId }) => s.post(`${V2}/recovery-code`, { deviceId, purpose: 'maintenance', reason: 'Automatic test' }, admin).then(ok),
  // The school's own picture: one that is missing on the server, then one that is there
  wallpaper: async ({ present }) => {
    if (present) {
      fs.mkdirSync(path.join(uploads, 'wallpapers'), { recursive: true });
      fs.writeFileSync(path.join(uploads, 'wallpapers', 'own.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    }
    const commands = [{ type: 'SET_APP_ALLOWLIST', payload: { apps: [{ packageName: 'com.example.learn' }] } }, { type: 'SET_WALLPAPER', payload: { url: `${s.base}/uploads/wallpapers/${present ? 'own' : 'missing'}.png` } }];
    return ok(await s.post('/api/web/policy/update', { policyId: 'p', commands }, admin));
  },
  cancel: () => s.post(`${V2}/exams/cancel`, { examId }, admin).then(ok),
  exam: async ({ sha, minutes }) => {
    await s.db.collection('whitelistedapps').updateOne({ appId: 'x' }, { $set: { sha256: sha } });
    const at = (m) => new Date(Date.now() + m * 60000).toISOString();
    ({ examId } = ok(await s.post(`${V2}/exams/create`, { title: 'Maths', batches: ['b'], packageName: 'com.example.exam', startsAt: at(minutes), endsAt: at(60) }, admin)));
    return {};
  },
  foreignPolicy: () => ({ envelope: signEnvelope('mdm-policy', { aud: 'another-tablet', version: 999, iat: Date.now(), content: {} }) }),
  state: async ({ deviceId }) => {
    const [d, p, c, e] = await Promise.all([
      s.db.collection('devices').findOne({ deviceId }), s.db.collection('devicepolicies').findOne({ deviceId, isdeleted: false }),
      s.db.collection('commandlogs').findOne({ deviceId }, { sort: { seq: -1 } }), s.db.collection('deviceactivitylogs').distinct('activityType', { deviceId })
    ]);
    return { mode: d?.compliance?.mode, policy: p?.applyStatus, lastCommand: c && `${c.type} ${c.status}`, events: e.join() };
  }
};
const control = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d)).on('end', async () => {
    try {
      res.end(JSON.stringify(await steps[req.url.slice(1)](JSON.parse(b || '{}'))));
    } catch (err) {
      console.error(`step ${req.url}: ${err.message}`);
      res.writeHead(500).end('{}');
    }
  });
});
await new Promise((r) => control.listen(0, '127.0.0.1', r));
const { token } = ok(await s.post(`${V2}/enrollment/create`, {}, admin));
const args = ['./gradlew', ':app:testDebugUnitTest', '--tests', '*EndToEndTest', '--console=plain', '-q', `-Pmdm.devServerUrl=${s.base}`, `-Pmdm.devPublicKey=${signingPublicKey()}`, `-Pmdm.e2e.code=${token.replaceAll('-', '')}`, `-Pmdm.e2e.control=http://127.0.0.1:${control.address().port}`];
const code = await new Promise((r) => spawn('sh', args, { cwd: new URL('../../Z7i_mdm/', import.meta.url), stdio: 'inherit' }).on('exit', r));
control.close();
await s.stop();
fs.rmSync(uploads, { recursive: true, force: true });
console.log(code === 0 ? 'Android end-to-end test passed' : 'Android end-to-end test FAILED');
process.exit(code);
