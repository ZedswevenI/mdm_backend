// Pretends to be a tablet: enrols, reports its policy as applied and answers every command.
// Usage: npm run dev:tablet -- <enrolment code>   (later runs need no code)
import { createPrivateKey, createPublicKey } from 'crypto';
import dotenv from 'dotenv';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { signingPublicKey } from '../../src/device/crypto.js';
import { newDeviceKey, openEnvelope, simTablet } from './sim-tablet.js';

dotenv.config();
const FILE = new URL('../../.fake-tablet.json', import.meta.url);
// Fixed to this computer on purpose, so it can never reach a real server
const base = `http://127.0.0.1:${process.env.PORT || 3000}`;
const saved = existsSync(FILE) ? JSON.parse(readFileSync(FILE)) : null;
const privateKey = saved && createPrivateKey(saved.key);
const pair = saved ? { privateKey, publicKey: createPublicKey(privateKey) } : newDeviceKey();
const key = signingPublicKey();
const t = simTablet(base, key, pair);

if (saved) t.deviceId = saved.deviceId;
else {
  const code = process.argv[2];
  if (!code) throw new Error('First run: npm run dev:tablet -- <enrolment code>');
  const r = await t.enroll(code);
  if (r.status !== 201) throw new Error(r.body?.message);
  writeFileSync(FILE, JSON.stringify({ deviceId: t.deviceId, key: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }) }));
}
await t.login();
const sync = async () => {
  const p = await t.policy();
  console.log(`policy ${p.version}: ${p.content.classroom.packages.length} apps, ${p.content.exams.length} exams, locked ${p.content.lock.locked}`);
  await t.report({ version: p.version, mode: p.content.lock.locked ? 'LOCKED' : 'CLASSROOM' });
  for (const c of await t.commands()) run(c);
};
const run = (c) => {
  console.log(`command ${c.type}`);
  t.answer(c.jti);
};
await t.connect();
console.log(`${t.deviceId} connected`);
t.ws.on('message', (d) => {
  const m = JSON.parse(d);
  if (m.type === 'SYNC') sync().catch((e) => console.error(e.message));
  if (m.type === 'COMMAND') run(openEnvelope(m.envelope, key));
});
t.ws.on('close', (c, r) => console.log(`closed ${c} ${r}`));
await sync();
setInterval(() => t.login(), 8 * 60000);
