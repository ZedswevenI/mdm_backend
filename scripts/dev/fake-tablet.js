// Pretends to be a tablet: registers, then answers every command with SUCCESS.
// Usage: npm run dev:tablet -- [deviceId]
import WebSocket from 'ws';

const deviceId = process.argv[2] || 'dev-tablet-001';
// Fixed to this computer on purpose, so it can never reach a real server
const ws = new WebSocket(`ws://127.0.0.1:${process.env.PORT || 3000}/ws/${deviceId}`);

const send = (message) => ws.send(JSON.stringify({ deviceId, ...message }));
const answer = (commandId, type) => {
  console.log(`command ${type}`);
  send({ event: 'COMMAND_RESULT', commandId, status: 'SUCCESS', message: `Simulated ${type}` });
};

ws.on('open', () => {
  console.log(`${deviceId} connected`);
  send({ event: 'REGISTER', deviceName: 'Fake tablet', manufacturer: 'Simulator', model: 'SIM-1', androidVersion: '14', sdkVersion: '34', batteryLevel: 80, mdmVersion: 'sim' });
});
ws.on('message', (data) => {
  const message = JSON.parse(data.toString());
  if (message.type === 'POLICY_PUSH') return message.payload.commands.forEach((c) => answer(c.commandId, c.type));
  answer(message.commandId, message.type);
});
ws.on('close', (code, reason) => console.log(`closed ${code} ${reason}`));
ws.on('error', (err) => console.error(err.message));
