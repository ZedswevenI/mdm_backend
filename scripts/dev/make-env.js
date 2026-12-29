// Creates a local development .env with fresh random secrets. Never overwrites.
import { randomBytes } from 'crypto';
import { newSigningKey } from '../../src/device/crypto.js';
import { readFileSync, writeFileSync, existsSync } from 'fs';

const root = new URL('../../', import.meta.url);
const target = new URL('.env', root);

if (existsSync(target)) {
  console.log('.env already exists, not changed.');
  process.exit(0);
}

const random = (bytes) => randomBytes(bytes).toString('base64url');
const values = {
  JWT_SECRET: random(48),
  JWT_REFRESH_SECRET: random(48),
  EXTERNAL_API_KEY: random(32),
  DEVICE_SIGNING_KEY: newSigningKey(),
  SEED_ADMIN_EMAIL: 'admin@dev.local',
  SEED_ADMIN_PASSWORD: random(12)
};

let env = readFileSync(new URL('.env.example', root), 'utf8');
for (const [name, value] of Object.entries(values)) {
  env = env.replace(new RegExp(`^${name}=.*$`, 'm'), `${name}=${value}`);
}
writeFileSync(target, env);
console.log('.env created. The admin login is in SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD.');
