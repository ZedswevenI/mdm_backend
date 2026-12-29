import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { pipeline } from 'stream/promises';
import { Readable, Transform } from 'stream';

const MAX_BYTES = 500 * 1024 * 1024;
const refuse = (message) => Object.assign(new Error(message), { statusCode: 422 });

const allowedHosts = () => (process.env.APK_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

/** SHA-256 of the signing certificate, from the APK Signing Block (scheme v2 or v3). */
export const signerOf = (apk) => {
  let end = apk.length - 22;
  while (end >= 0 && apk.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw refuse('This is not an APK file');
  const directory = apk.readUInt32LE(end + 16);
  if (directory < 32 || apk.toString('latin1', directory - 16, directory) !== 'APK Sig Block 42') throw refuse('The APK is not signed with scheme v2 or later');
  let pos = directory - Number(apk.readBigUInt64LE(directory - 24));
  while (pos < directory - 24) {
    const size = Number(apk.readBigUInt64LE(pos));
    const id = apk.readUInt32LE(pos + 8);
    if (id === 0x7109871a || id === 0xf05368c0) {
      // signers > signer > signed data > digests, certificates > certificate
      const digests = pos + 12 + 12;
      const certificate = digests + 4 + apk.readUInt32LE(digests) + 4;
      const der = apk.subarray(certificate + 4, certificate + 4 + apk.readUInt32LE(certificate));
      return createHash('sha256').update(der).digest('base64url');
    }
    pos += 8 + size;
  }
  throw refuse('The APK is not signed with scheme v2 or later');
};

export const inspectApk = async (address) => {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw refuse('The app has no download address');
  }
  // Without a fixed list, this could be used to reach machines inside our own network
  if (url.protocol !== 'https:' || !allowedHosts().includes(url.hostname)) throw refuse('Downloads are only allowed over https from the hosts in APK_HOSTS');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120000) }).catch(() => null);
  if (!response?.ok) throw refuse('The file could not be downloaded');
  const file = path.join(os.tmpdir(), `mdm-${randomUUID()}.apk`);
  const hash = createHash('sha256');
  let size = 0;
  try {
    const measure = new Transform({
      transform(chunk, _e, done) {
        size += chunk.length;
        hash.update(chunk);
        done(size > MAX_BYTES ? refuse('The file is too large') : null, chunk);
      }
    });
    await pipeline(Readable.fromWeb(response.body), measure, fs.createWriteStream(file));
    return { sha256: hash.digest('base64url'), signerSha256: signerOf(await fs.promises.readFile(file)), sizeBytes: size };
  } finally {
    await fs.promises.rm(file, { force: true });
  }
};
