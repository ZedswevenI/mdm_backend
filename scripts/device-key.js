// Prints the public key to build into the Android app. With --new it creates a private key for DEVICE_SIGNING_KEY.
import dotenv from 'dotenv';
import { newSigningKey, signingPublicKey } from '../src/device/crypto.js';

dotenv.config();
if (process.argv.includes('--new')) {
  process.env.DEVICE_SIGNING_KEY = newSigningKey();
  console.log(`DEVICE_SIGNING_KEY=${process.env.DEVICE_SIGNING_KEY}\n(secret: store it only in the server's settings)\n`);
}
console.log(`Public key for the app:\n${signingPublicKey()}`);
