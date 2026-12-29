// A tablet with a real key pair, for tests and for "npm run dev:tablet".
import { createPublicKey, generateKeyPairSync, sign, verify } from 'crypto';
import WebSocket from 'ws';

export const newDeviceKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const spki = (pair) => pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const signText = (pair, text) => sign('sha256', Buffer.from(text), pair.privateKey).toString('base64');

/** Checks a signed message the way the Android app does. */
export const openEnvelope = (envelope, serverKey) => {
  const [head, body, signature] = envelope.split('.');
  const key = createPublicKey({ key: Buffer.from(serverKey, 'base64'), format: 'der', type: 'spki' });
  if (!verify('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))) throw new Error('Bad signature');
  return { typ: JSON.parse(Buffer.from(head, 'base64url')).typ, ...JSON.parse(Buffer.from(body, 'base64url')) };
};

export const simTablet = (base, serverKey, pair = newDeviceKey()) => {
  const call = async (method, path, body, token) => {
    const res = await fetch(`${base}/api/v2/device${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const t = {
    pair, call, deviceId: null, token: null, messages: [],
    hardware: { manufacturer: 'Simulator', model: 'SIM-2', androidVersion: '14', sdkVersion: '34' },
    async enroll(token) {
      const r = await call('POST', '/enroll', { token, publicKey: spki(pair), signature: signText(pair, `enroll:${token}`), agentVersion: 'sim', hardware: t.hardware });
      if (r.status === 201) Object.assign(t, { deviceId: r.body.data.deviceId, secret: r.body.data.recoverySecret });
      return r;
    },
    async login(as = t.deviceId) {
      const { nonce } = (await call('POST', '/nonce', { deviceId: as })).body.data;
      const proof = { deviceId: as, nonce, signature: signText(pair, `login:${as}:${nonce}`) };
      const r = await call('POST', '/token', proof);
      if (r.status === 200) t.token = r.body.data.token;
      return { ...r, proof };
    },
    policy: async () => openEnvelope((await call('GET', '/policy', null, t.token)).body.data.envelope, serverKey),
    commands: async () => (await call('GET', '/commands', null, t.token)).body.data.envelopes.map((e) => openEnvelope(e, serverKey)),
    report: (more) => call('POST', '/report', { version: 1, status: 'APPLIED', mode: 'CLASSROOM', controls: [], ...more }, t.token),
    async connect() {
      t.ws = new WebSocket(`${base.replace('http', 'ws')}/ws/${t.deviceId}`, { headers: { Authorization: `Bearer ${t.token}` } });
      t.ws.on('message', (d) => t.messages.push(JSON.parse(d)));
      await new Promise((resolve, reject) => t.ws.once('open', resolve).once('error', reject));
    },
    answer: (jti, status = 'SUCCESS') => t.ws.send(JSON.stringify({ event: 'COMMAND_RESULT', commandId: jti, status, message: 'simulated' }))
  };
  return t;
};
