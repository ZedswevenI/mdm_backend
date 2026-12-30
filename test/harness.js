// Starts the real server against its own throwaway database on this computer.
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import net from 'net';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { newSigningKey } from '../src/device/crypto.js';

const root = fileURLToPath(new URL('..', import.meta.url));
export const PASSWORD = 'Test-password-123';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

export const serverEnv = (extra = {}) => ({
  ...process.env,
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  JWT_SECRET: randomBytes(48).toString('base64url'),
  JWT_REFRESH_SECRET: randomBytes(48).toString('base64url'),
  ALLOW_LEGACY_TABLETS: 'true',
  DEVICE_SIGNING_KEY: newSigningKey(),
  EXTERNAL_API_KEY: 'test-external-key-0123456789abcdef',
  SEED_ADMIN_EMAIL: 'root@test.local',
  SEED_ADMIN_PASSWORD: PASSWORD,
  SERVER_PUBLIC_URL: 'http://127.0.0.1',
  APK_PATH: 'no-apk-in-tests.apk',
  WIFI_SSID: '',
  IMS_API_URL: 'http://127.0.0.1:9',
  LOG_LEVEL: 'info',
  ...extra
});

export const launch = (env) => {
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env });
  const out = { text: '' };
  child.stdout.on('data', (d) => (out.text += d));
  child.stderr.on('data', (d) => (out.text += d));
  const exited = new Promise((r) => child.once('exit', (code) => r(code)));
  return { child, out, exited };
};

export const start = async (extra) => {
  const port = await freePort();
  const uri = `mongodb://127.0.0.1:27017/z7i_mdm_test_${randomBytes(4).toString('hex')}`;
  const env = serverEnv({ PORT: String(port), MONGO_URI: uri, ...extra });
  const db = await mongoose.createConnection(uri).asPromise();
  const { child, out, exited } = launch(env);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 240) throw new Error(`Server did not start:\n${out.text}`);
    try {
      await fetch(`${base}/health`);
      break;
    } catch {
      await wait(250);
    }
  }
  const post = async (path, body = {}, headers = {}) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const login = async (email) => {
    const r = await post('/api/web/auth/login', { email, password: PASSWORD });
    return { Authorization: `Bearer ${r.body.data.accessToken}` };
  };
  const hash = await bcrypt.hash(PASSWORD, 4);
  const addUser = async (role, name = role) => {
    const doc = { userId: `u-${name}`, full_name: name, email: `${name}@test.local`, password: hash, role, isActive: true, isdeleted: false };
    await db.collection('users').insertOne(doc);
    return doc;
  };
  // A minimal tablet: registers, records everything it is sent and answers it
  const tablet = async (deviceId, answer = () => 'SUCCESS') => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/${deviceId}`);
    const got = [];
    const self = { ws, got, answer };
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      got.push(m);
      const status = m.commandId && self.answer(m.type);
      if (status) ws.send(JSON.stringify({ event: 'COMMAND_RESULT', commandId: m.commandId, status, message: 'simulated' }));
    });
    await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
    ws.send(JSON.stringify({ event: 'REGISTER', model: 'SIM' }));
    await until(async () => db.collection('devices').findOne({ deviceId, connected: true }));
    await wait(250);
    const types = () => got.flatMap((m) => (m.type === 'POLICY_PUSH' ? m.payload.commands.map((c) => c.type) : [m.type]));
    return Object.assign(self, { types, send: (m) => ws.send(JSON.stringify(m)), close: () => new Promise((r) => { ws.once('close', r); ws.close(); }) });
  };
  const stop = async () => {
    child.kill();
    await exited;
    await db.dropDatabase();
    await db.close();
  };
  return { base, port, db, post, login, addUser, tablet, stop, out, env };
};

export const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error('Timed out waiting');
    await wait(50);
  }
};
export { wait };
