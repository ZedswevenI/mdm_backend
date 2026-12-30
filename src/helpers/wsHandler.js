import jwt from 'jsonwebtoken';
import Device from '../models/Device.js';
import CommandLog from '../models/CommandLog.js';
import logger from './logger.js';
import constants from './constants.js';
import { v4 as uuidv4 } from 'uuid';
import DevicePolicy from '../models/DevicePolicy.js';
import logActivity from './activityLogger.js';
import PendingCommand from '../models/PendingCommand.js';
import User from '../models/User.js';
import policyCommands from './policyCommands.js';
import { setupMissing } from './secondStep.js';
import { sessionIsCurrent } from './session.js';
import { signEnvelope } from '../device/crypto.js';
import { socketId } from '../device/auth.js';

const deviceConnections = new Map();
const screenshotCallbacks = new Map();
const adminConnections = new Map();
const lastConnectAt = new Map();

// Some older app builds reconnect in a tight loop instead of backing off.
// Reject same-device reconnects faster than this so we don't pay the DB
// write + broadcast cost for every spin of that loop.
const MIN_RECONNECT_INTERVAL_MS = 3000;

const broadcastToAdmins = (payload) => {
  const data = JSON.stringify(payload);
  adminConnections.forEach(({ ws }) => {
    if (ws.readyState === 1) ws.send(data);
  });
};

const PING_MS = 30000;

const setupWebSocket = (wss) => {
  // Ends connections that stopped answering, so dead tablets do not look online
  const heartbeat = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, PING_MS);
  wss.on('close', () => clearInterval(heartbeat));
  wss.on('connection', async (ws, req) => {
    ws.on('pong', () => (ws.isAlive = true));
    try {
      const path = socketId(req.url);
      if (!path) {
        ws.close(1008, 'Device ID or admin-monitor required');
        return;
      }
      if (path === 'admin-monitor') {
        const url = new URL(req.url, `http://${req.headers.host}`);
        const token = url.searchParams.get('token');
        if (!token) {
          ws.close(1008, 'Token required for admin monitor');
          return;
        }
        let decoded;
        try {
          decoded = jwt.verify(token, process.env.JWT_SECRET);
        } catch {
          ws.close(1008, 'Invalid token');
          return;
        }
        const user = await User.findOne({ userId: decoded.userId, isActive: true, isdeleted: false });
        if (!user || !sessionIsCurrent(decoded, user) || setupMissing(user)) {
          ws.close(1008, 'Invalid token');
          return;
        }
        if (ws.readyState !== 1) return;
        const sessionId = `admin_${decoded.userId}_${Date.now()}`;
        adminConnections.set(sessionId, { ws, userId: decoded.userId });
        logger.info(`[WS] Admin monitor connected: ${decoded.userId} (${sessionId})`);
        const onlineDeviceIds = Array.from(deviceConnections.keys());
        ws.send(
          JSON.stringify({
            event: 'INITIAL_STATE',
            onlineIds: onlineDeviceIds
          })
        );
        ws.on('close', () => {
          adminConnections.delete(sessionId);
          logger.info(`[WS] Admin monitor disconnected: ${sessionId}`);
        });
        ws.on('error', () => adminConnections.delete(sessionId));
        return;
      }
      const deviceId = path;
      if (!deviceId) {
        ws.close(1008, 'Device ID required');
        return;
      }
      const now = Date.now();
      const lastConnect = lastConnectAt.get(deviceId);
      if (lastConnect && now - lastConnect < MIN_RECONNECT_INTERVAL_MS) {
        logger.warn(`[WS] Reconnect storm from ${deviceId} — rejecting (${now - lastConnect}ms since last connect)`);
        ws.close(1008, 'Reconnecting too fast');
        return;
      }
      lastConnectAt.set(deviceId, now);
      const existing = deviceConnections.get(deviceId);
      if (existing && existing !== ws && existing.readyState === 1) {
        logger.warn(`[WS] Duplicate connection for ${deviceId} — closing stale socket`);
        existing.close(1000, 'Replaced by new connection');
      }
      deviceConnections.set(deviceId, ws);
      ws.trusted = req.trusted === true;
      // Admins are told about the connection only once we know the device is not
      // deleted; otherwise every retry of a deleted device would reach the portal.
      let announced = false;
      const announceConnected = () => {
        if (ws.readyState !== 1) return;
        announced = true;
        logger.info(`[WS] Device connected: ${deviceId}`);
        logActivity(deviceId, 'DEVICE_CONNECTED', {}, null, 'websocket');
        const connectedAt = new Date();
        broadcastToAdmins({ event: 'DEVICE_CONNECTED', deviceId, lastSeen: connectedAt.toISOString() });
        Device.findOneAndUpdate({ deviceId }, { connected: true, lastSeen: connectedAt }, { returnDocument: 'after' }).catch((err) => logger.error(`[WS] DB connect update error: ${err.message}`));
      };
      // A device the admin deleted must not come back on its own
      Device.exists({ deviceId, isdeleted: true })
        .then((deleted) => {
          if (!deleted) return announceConnected();
          logger.warn(`[WS] Rejecting deleted device: ${deviceId}`);
          ws.close(1008, 'Device removed by admin');
        })
        .catch((err) => {
          logger.error(`[WS] Deleted-device check failed for ${deviceId}: ${err.message}`);
          announceConnected();
        });
      ws.on('message', (data) => {
        let message;
        try {
          message = JSON.parse(data.toString());
        } catch (err) {
          logger.error(`[WS] Invalid JSON from ${deviceId}: ${err.message}`);
          return;
        }
        handleDeviceMessage(deviceId, message).catch((err) => {
          logger.error(`[WS] Unhandled error in handleDeviceMessage for ${deviceId}: ${err.message}`);
        });
      });
      ws.on('close', () => {
        // A newer connection may have replaced this one; it must stay registered
        const replaced = deviceConnections.has(deviceId) && deviceConnections.get(deviceId) !== ws;
        if (replaced) return;
        deviceConnections.delete(deviceId);
        if (!announced) return;
        logger.info(`[WS] Device disconnected: ${deviceId}`);
        logActivity(deviceId, 'DEVICE_DISCONNECTED', {}, null, 'websocket');
        const disconnectedAt = new Date();
        broadcastToAdmins({ event: 'DEVICE_DISCONNECTED', deviceId, lastSeen: disconnectedAt.toISOString() });
        Device.findOneAndUpdate({ deviceId }, { connected: false, lastSeen: disconnectedAt }, { returnDocument: 'after' }).catch((err) => logger.error(`[WS] DB disconnect update error: ${err.message}`));
      });
      ws.on('error', (err) => {
        logger.error(`[WS] Error from ${deviceId}: ${err.message}`);
      });
    } catch (err) {
      logger.error(`[WS] Connection handler error: ${err.message}`);
      ws.close(1011, 'Internal error');
    }
  });
};

const handleDeviceMessage = async (deviceId, message) => {
  const { event } = message;
  // Tablets with an identity use the device API for everything except answers and presence
  if (deviceConnections.get(deviceId)?.trusted && !['COMMAND_RESULT', 'LOCATION_RESULT', 'SCREENSHOT_RESULT'].includes(event)) return;
  if (event === 'REGISTER') {
    if (await Device.exists({ deviceId, isdeleted: true })) {
      logger.warn(`[WS] REGISTER from deleted device ${deviceId} — ignored`);
      deviceConnections.get(deviceId)?.close(1008, 'Device removed by admin');
      return;
    }
    try {
      await Device.findOneAndUpdate(
        { deviceId },
        {
          deviceId,
          deviceName: message.deviceName || message.model || 'Unknown',
          manufacturer: message.manufacturer || 'Unknown',
          model: message.model || 'Unknown',
          androidVersion: message.androidVersion || 'Unknown',
          sdkVersion: message.sdkVersion || '',
          serialNumber: message.serialNumber || '',
          batteryLevel: message.batteryLevel != null ? Number(message.batteryLevel) : null,
          mdmVersion: message.mdmVersion || '',
          connected: true,
          lastSeen: new Date(),
          registeredAt: new Date()
        },
        { upsert: true, returnDocument: 'after' }
      );
      logger.info(`[WS] Device registered/updated: ${deviceId} — ${message.model}`);
      logActivity(deviceId, 'DEVICE_REGISTERED', { model: message.model, androidVersion: message.androidVersion }, null, 'websocket');
      broadcastToAdmins({
        event: 'DEVICE_REGISTERED',
        deviceId,
        deviceName: message.deviceName || message.model || 'Unknown',
        model: message.model,
        batteryLevel: message.batteryLevel != null ? Number(message.batteryLevel) : null,
        androidVersion: message.androidVersion,
        lastSeen: new Date().toISOString()
      });
    } catch (err) {
      logger.error(`[WS] Failed to register device: ${err.message}`);
    }
    const locked = await isHardLocked(deviceId);
    if (locked) {
      // Repeated on every connection, so a lock made while the tablet was offline still takes effect
      await sendHardLock(deviceId);
    }
    try {
      const pending = locked ? null : await DevicePolicy.findOne({ deviceId, applyStatus: 'PENDING', isdeleted: false }).sort({ lastAppliedAt: -1 });
      if (pending && (await pushPolicyToDevice(deviceId, pending))) {
        logger.info(`[WS] Sent pending policy to reconnected device: ${deviceId}`);
      }
    } catch (err) {
      logger.error(`[WS] Auto-push on reconnect failed: ${err.message}`);
    }
    try {
      const now = new Date();
      await PendingCommand.updateMany({ deviceId, status: 'PENDING', expiresAt: { $lte: now } }, { status: 'EXPIRED' });
      const pendingCmds = await PendingCommand.find({
        deviceId,
        status: 'PENDING',
        ...(locked ? { type: { $in: constants.SAFE_WHILE_LOCKED } } : {})
      }).sort({ createdAt: 1 });

      if (pendingCmds.length > 0) {
        const ws = deviceConnections.get(deviceId);
        if (ws && ws.readyState === 1) {
          for (const pending of pendingCmds) {
            try {
              ws.send(
                JSON.stringify({
                  commandId: pending.commandId,
                  type: pending.type,
                  payload: pending.payload
                })
              );
              pending.status = 'DELIVERED';
              pending.deliveredAt = now;
              await pending.save();

              await CommandLog.findOneAndUpdate({ commandId: pending.commandId }, { status: constants.COMMAND_STATUS.SENT, resolvedAt: now });
            } catch (err) {
              logger.error(`[WS] Failed to deliver pending command ${pending.commandId} to ${deviceId}: ${err.message}`);
            }
          }
          logger.info(`[WS] Delivered ${pendingCmds.length} pending broadcast command(s) to reconnected device: ${deviceId}`);
        }
      }
    } catch (err) {
      logger.error(`[WS] Pending command delivery failed for ${deviceId}: ${err.message}`);
    }
    return;
  }

  if (event === 'COMMAND_RESULT') {
    const { commandId } = message;
    const resultMsg = String(message.message ?? '').slice(0, 1000);
    const status = message.status === constants.COMMAND_STATUS.SUCCESS ? constants.COMMAND_STATUS.SUCCESS : constants.COMMAND_STATUS.FAILURE;
    if (typeof commandId !== 'string') return;
    logger.info(`[WS] Result from ${deviceId} — cmd:${commandId} status:${status} — ${resultMsg}`);
    try {
      const log = await CommandLog.findOneAndUpdate({ commandId, deviceId }, { status, resultMsg, resolvedAt: new Date() }, { returnDocument: 'after' });
      logActivity(deviceId, 'COMMAND_RESULT', { commandId, status, resultMsg }, null, 'websocket');
      const released = status === 'SUCCESS' && ['REMOVE_MDM', 'FACTORY_RESET'].includes(log?.type);
      await Device.updateOne({ deviceId }, { lastSeen: new Date(), ...(released ? { releasedAt: new Date() } : {}) });
      await recordPolicyResult(deviceId, commandId, status, resultMsg);
      const cb = screenshotCallbacks.get(commandId);
      if (cb && cb.deviceId === deviceId && status === 'FAILURE') {
        clearTimeout(cb.timer);
        screenshotCallbacks.delete(commandId);
        cb.resolve({ error: resultMsg || 'Screenshot failed' });
      }
    } catch (err) {
      logger.error(`[WS] Failed to update command log: ${err.message}`);
    }
    return;
  }
  if (event === 'SCREENSHOT_RESULT') {
    const { commandId, image } = message;
    if (typeof commandId !== 'string') return;
    console.log(`[WS] Screenshot result from ${deviceId} — cmd:${commandId} (${(image?.length / 1024).toFixed(0)} KB)`);
    const cb = screenshotCallbacks.get(commandId);
    if (cb && cb.deviceId === deviceId) {
      clearTimeout(cb.timer);
      cb.resolve({ image });
      screenshotCallbacks.delete(commandId);
    }
    try {
      await CommandLog.findOneAndUpdate({ commandId, deviceId }, { status: 'SUCCESS', resultMsg: 'Screenshot captured', resolvedAt: new Date() }, { returnDocument: 'after' });
      logActivity(deviceId, 'SCREENSHOT_CAPTURED', { commandId }, null, 'websocket');
    } catch (err) {
      console.error('[WS] Failed to update command log:', err.message);
    }
    return;
  }

  if (event === 'LOCATION_UPDATE') {
    const { latitude, longitude, accuracy, provider, mdmVersion } = message;
    logger.info(`[WS] Periodic location from ${deviceId} — ${latitude}, ${longitude} (±${accuracy}m)`);
    try {
      await Device.findOneAndUpdate(
        { deviceId },
        {
          location: { latitude, longitude, accuracy, provider, capturedAt: new Date() },
          ...(mdmVersion ? { mdmVersion } : {}),
          lastSeen: new Date()
        }
      );
      logActivity(deviceId, 'LOCATION_UPDATED', { latitude, longitude, accuracy, provider }, null, 'websocket');
      broadcastToAdmins({ event: 'LOCATION_UPDATED', deviceId, latitude, longitude, accuracy, provider });
    } catch (err) {
      logger.error(`[WS] Failed to save periodic location: ${err.message}`);
    }
    return;
  }
  if (event === 'LOCATION_RESULT') {
    const { commandId, latitude, longitude, accuracy, provider } = message;
    if (typeof commandId !== 'string') return;
    logger.info(`[WS] Location from ${deviceId} — ${latitude}, ${longitude} (±${accuracy}m via ${provider})`);
    try {
      await Device.findOneAndUpdate(
        { deviceId },
        {
          location: { latitude, longitude, accuracy, provider, capturedAt: new Date() },
          lastSeen: new Date()
        },
        { returnDocument: 'after' }
      );
      await CommandLog.findOneAndUpdate({ commandId, deviceId }, { status: 'SUCCESS', resultMsg: `${latitude}, ${longitude} (±${Math.round(accuracy)}m)`, resolvedAt: new Date() }, { returnDocument: 'after' });
      logActivity(deviceId, 'LOCATION_UPDATED', { commandId, latitude, longitude, accuracy, provider }, null, 'websocket');
      broadcastToAdmins({ event: 'LOCATION_UPDATED', deviceId, latitude, longitude, accuracy, provider });
    } catch (err) {
      logger.error(`[WS] Failed to save location: ${err.message}`);
    }
    return;
  }
  if (event === 'ACTIVITY_LOG') {
    const { activityType, meta = {} } = message;
    if (activityType) {
      try {
        await logActivity(deviceId, activityType, meta, null, 'websocket');
        logger.info(`[WS] Activity log from ${deviceId}: ${activityType}`);
      } catch (err) {
        logger.error(`[WS] ACTIVITY_LOG handler failed for ${deviceId}: ${err.message}`);
      }
    }
    return;
  }
  logger.warn(`[WS] Unknown event from ${deviceId}: ${event}`);
};

const hasIdentity = async (deviceId) => !!(await Device.exists({ deviceId, keyThumbprint: { $ne: null } }));

/** Tells a tablet that something changed. It then fetches the signed policy itself. */
const notifySync = (deviceId) => {
  const ws = deviceConnections.get(deviceId);
  if (!ws?.trusted || ws.readyState !== 1) return false;
  ws.send(JSON.stringify({ type: 'SYNC' }));
  return true;
};
const notifyAllSync = () => deviceConnections.forEach((_ws, deviceId) => notifySync(deviceId));

const commandEnvelope = (log) =>
  signEnvelope('mdm-command', { aud: log.deviceId, jti: log.commandId, seq: log.seq, iat: log.sentAt.getTime(), exp: log.expiresAt.getTime(), type: log.type, args: log.payload ?? {} });

const sendSignedCommand = async (deviceId, command, issuedBy) => {
  const minutes = constants.SIGNED_COMMANDS[command.type];
  if (!minutes) return notifySync(deviceId);
  const { commandSeq: seq } = await Device.findOneAndUpdate({ deviceId }, { $inc: { commandSeq: 1 } }, { returnDocument: 'after' });
  const ws = deviceConnections.get(deviceId);
  const online = ws?.trusted && ws.readyState === 1;
  const log = await CommandLog.create({ ...command, deviceId, issuedBy, seq, expiresAt: new Date(Date.now() + minutes * 60000), status: online ? 'SENT' : 'DEVICE_OFFLINE' });
  // An offline tablet fetches it when it connects, if it has not expired by then
  if (online) ws.send(JSON.stringify({ type: 'COMMAND', envelope: commandEnvelope(log) }));
  return !!online;
};

const isHardLocked = async (deviceId) => !!(await Device.exists({ deviceId, lockStatus: 'HARD_LOCK' }));

/** Sends the commands that make a tablet unusable while keeping it managed. */
const sendHardLock = async (deviceId) => {
  if (await hasIdentity(deviceId)) return notifySync(deviceId);
  let sent = false;
  for (const { type, payload } of constants.HARD_LOCK_COMMANDS) {
    if (await sendCommandToDevice(deviceId, { commandId: uuidv4(), type, payload })) sent = true;
  }
  return sent;
};

/** A policy counts as applied only when the tablet has confirmed its commands. */
const recordPolicyResult = async (deviceId, commandId, status, message) => {
  const doc = await DevicePolicy.findOneAndUpdate(
    { deviceId, isdeleted: false, 'results.commandId': commandId },
    { $set: { 'results.$.status': status, 'results.$.message': message } },
    { returnDocument: 'after' }
  );
  if (!doc || doc.results.some((r) => r.status === 'SENT')) return;
  const counted = doc.results.filter((r) => !constants.MAY_FAIL.includes(r.type));
  const failed = counted.filter((r) => r.status === 'FAILURE').length;
  const applyStatus = failed === 0 ? 'APPLIED' : failed === counted.length ? 'FAILED' : 'PARTIAL';
  // Only if no newer delivery has started meanwhile
  await DevicePolicy.updateOne({ _id: doc._id, 'results.commandId': commandId }, { applyStatus });
};

/** Sends a command now, or keeps it for the next connection. A newer one of the same type replaces it. */
const sendOrQueue = async (deviceId, command, days = 30) => {
  if (await hasIdentity(deviceId)) return notifySync(deviceId);
  await PendingCommand.updateMany({ deviceId, type: command.type, source: 'direct', status: 'PENDING' }, { status: 'EXPIRED' });
  if (await sendCommandToDevice(deviceId, command)) return true;
  await PendingCommand.create({ ...command, deviceId, source: 'direct', expiresAt: new Date(Date.now() + days * 86400000) });
  return false;
};

const sendCommandToDevice = async (deviceId, command, issuedBy = null) => {
  if (await hasIdentity(deviceId)) return sendSignedCommand(deviceId, command, issuedBy);
  const ws = deviceConnections.get(deviceId);
  const isOnline = ws && ws.readyState === 1;
  if (!isOnline) {
    logger.warn(`[WS][DEBUG] "${deviceId}" (len ${deviceId.length}) offline`);
  }
  try {
    await CommandLog.create({
      commandId: command.commandId,
      deviceId,
      type: command.type,
      payload: command.payload,
      issuedBy,
      status: isOnline ? constants.COMMAND_STATUS.SENT : constants.COMMAND_STATUS.DEVICE_OFFLINE
    });
  } catch (err) {
    logger.error(`[WS] CommandLog.create failed for ${deviceId} cmd:${command.commandId}: ${err.message}`);
  }
  if (!isOnline) return false;
  try {
    ws.send(JSON.stringify(command));
  } catch (err) {
    logger.error(`[WS] ws.send failed for ${deviceId}: ${err.message}`);
    return false;
  }
  return true;
};

const broadcastCommand = async (command, expiresAt, issuedBy = null) => {
  const queue = !constants.NOT_QUEUED.includes(command.type);
  const allDevices = await Device.find({ isdeleted: false }).select('deviceId keyThumbprint').lean();
  const commandLogs = [];
  const pendingDocs = [];
  const sent = [];
  for (const { deviceId, keyThumbprint } of allDevices) {
    if (keyThumbprint) {
      if (await sendSignedCommand(deviceId, { ...command, commandId: `${command.commandId}_${deviceId}` }, issuedBy)) sent.push(deviceId);
      continue;
    }
    const ws = deviceConnections.get(deviceId);
    const isOnline = ws && ws.readyState === 1;
    const perDeviceCommandId = `${command.commandId}_${deviceId}`;
    if (isOnline) {
      try {
        ws.send(JSON.stringify({ ...command, commandId: perDeviceCommandId }));
        sent.push(deviceId);
      } catch (err) {
        logger.error(`[WS] broadcastCommand ws.send failed for ${deviceId}: ${err.message}`);
      }
      commandLogs.push({
        commandId: perDeviceCommandId,
        deviceId,
        type: command.type,
        payload: command.payload,
        issuedBy,
        status: constants.COMMAND_STATUS.SENT
      });
    } else {
      commandLogs.push({
        commandId: perDeviceCommandId,
        deviceId,
        type: command.type,
        payload: command.payload,
        issuedBy,
        status: constants.COMMAND_STATUS.DEVICE_OFFLINE
      });
      if (queue) pendingDocs.push({
        commandId: perDeviceCommandId,
        deviceId,
        type: command.type,
        payload: command.payload,
        source: 'broadcast',
        status: 'PENDING',
        expiresAt
      });
    }
  }
  if (commandLogs.length > 0) {
    CommandLog.insertMany(commandLogs, { ordered: false }).catch((err) => logger.error(`[WS] broadcastCommand CommandLog.insertMany failed: ${err.message}`));
  }
  if (pendingDocs.length > 0) {
    PendingCommand.insertMany(pendingDocs, { ordered: false }).catch((err) => logger.error(`[WS] broadcastCommand PendingCommand.insertMany failed: ${err.message}`));
  }
  logger.info(`[WS] Broadcast ${command.type} — online: ${sent.length}, offline queued: ${pendingDocs.length}`);
  return { sent, offlineQueued: pendingDocs.length };
};

const getConnectedDevices = () => Array.from(deviceConnections.keys());

/** Closes a device's socket if it is online. Returns whether it was connected. */
const disconnectDevice = (deviceId, reason = 'Disconnected by admin') => {
  const ws = deviceConnections.get(deviceId);
  if (!ws) return false;
  deviceConnections.delete(deviceId);
  try {
    ws.close(1008, reason);
  } catch (err) {
    logger.error(`[WS] disconnectDevice close failed for ${deviceId}: ${err.message}`);
  }
  return true;
};

const waitForScreenshot = (commandId, deviceId, timeoutMs = 30000) => {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      screenshotCallbacks.delete(commandId);
      resolve({});
    }, timeoutMs);
    screenshotCallbacks.set(commandId, { deviceId, resolve, timer });
  });
};

/** Sends a saved DevicePolicy one command at a time, so the tablet answers each of them. */
const pushPolicyToDevice = async (deviceId, policy) => {
  if (await hasIdentity(deviceId)) {
    await DevicePolicy.updateOne({ _id: policy._id }, { applyStatus: 'PENDING' });
    return notifySync(deviceId);
  }
  const online = () => deviceConnections.get(deviceId)?.readyState === 1;
  // A policy would give a locked tablet its apps back; it is sent on unlock instead
  const canSend = online() && !(await isHardLocked(deviceId));
  const commands = canSend ? policyCommands(policy.commands).map((c) => ({ commandId: uuidv4(), ...c })) : [];
  await DevicePolicy.updateOne({ _id: policy._id }, { applyStatus: 'PENDING', results: commands.map(({ commandId, type }) => ({ commandId, type, status: 'SENT' })) });
  for (const command of commands) {
    if (!(await sendCommandToDevice(deviceId, command, policy.appliedBy))) return false;
  }
  return commands.length > 0;
};

/** Ends the live monitor of a user who lost access. */
const disconnectUser = (userId) => {
  adminConnections.forEach((c) => {
    if (c.userId === userId) c.ws.close(1008, 'Access removed');
  });
};

const wsHandler = {
  setupWebSocket,
  broadcastToAdmins,
  sendCommandToDevice,
  sendOrQueue,
  sendHardLock,
  isHardLocked,
  disconnectUser,
  hasIdentity,
  notifySync,
  notifyAllSync,
  commandEnvelope,
  broadcastCommand,
  getConnectedDevices,
  disconnectDevice,
  waitForScreenshot,
  pushPolicyToDevice
};

export default wsHandler;
