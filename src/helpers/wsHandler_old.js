import jwt from 'jsonwebtoken';
import Device from '../models/Device.js';
import CommandLog from '../models/CommandLog.js';
import logger from './logger.js';
import constants from './constants.js';
import { v4 as uuidv4 } from 'uuid';
import DevicePolicy from '../models/DevicePolicy.js';
import logActivity from './activityLogger.js';

const deviceConnections = new Map();
const screenshotCallbacks = new Map();
const adminConnections = new Map();

const broadcastToAdmins = (payload) => {
  const data = JSON.stringify(payload);
  adminConnections.forEach((ws) => {
    if (ws.readyState === 1) ws.send(data);
  });
};

const setupWebSocket = (wss) => {
  wss.on('connection', (ws, req) => {
    try {
      const { pathname } = new URL(req.url, `http://${req.headers.host}`);
      const path = pathname.split('/ws/')[1];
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
        const sessionId = `admin_${decoded.userId}_${Date.now()}`;
        adminConnections.set(sessionId, ws);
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
      logger.info(`[WS] Device connected: ${deviceId}`);
      deviceConnections.set(deviceId, ws);
      logActivity(deviceId, 'DEVICE_CONNECTED', {}, null, 'websocket');
      const connectedAt = new Date();
      broadcastToAdmins({ event: 'DEVICE_CONNECTED', deviceId, lastSeen: connectedAt.toISOString() });
      Device.findOneAndUpdate({ deviceId }, { connected: true, lastSeen: connectedAt }, { returnDocument: 'after' }).catch((err) => logger.error(`[WS] DB connect update error: ${err.message}`));
      ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString());
          handleDeviceMessage(deviceId, message);
        } catch (err) {
          logger.error(`[WS] Invalid message from ${deviceId}: ${err.message}`);
        }
      });
      ws.on('close', () => {
        logger.info(`[WS] Device disconnected: ${deviceId}`);
        deviceConnections.delete(deviceId);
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
  if (event === 'REGISTER') {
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
    try {
      const pending = await DevicePolicy.findOne({
        deviceId,
        applyStatus: 'PENDING',
        isdeleted: false
      });
      if (pending) {
        for (const cmd of pending.commands) {
          const command = { commandId: uuidv4(), type: cmd.type, payload: cmd.payload || {} };
          const ws = deviceConnections.get(deviceId);
          if (ws && ws.readyState === 1) {
            ws.send(JSON.stringify(command));
            await CommandLog.create({
              commandId: command.commandId,
              deviceId,
              type: command.type,
              payload: command.payload,
              status: 'SENT'
            });
          }
        }
        await DevicePolicy.findOneAndUpdate({ _id: pending._id }, { applyStatus: 'APPLIED', lastAppliedAt: new Date() });
        logger.info(`[WS] Auto-pushed pending policy to reconnected device: ${deviceId}`);
      }
    } catch (err) {
      logger.error(`[WS] Auto-push on reconnect failed: ${err.message}`);
    }
    return;
  }

  if (event === 'COMMAND_RESULT') {
    const { commandId, status, message: resultMsg } = message;
    logger.info(`[WS] Result from ${deviceId} — cmd:${commandId} status:${status} — ${resultMsg}`);
    try {
      await CommandLog.findOneAndUpdate({ commandId }, { status, resultMsg, resolvedAt: new Date() }, { returnDocument: 'after' });
      logActivity(deviceId, 'COMMAND_RESULT', { commandId, status, resultMsg }, null, 'websocket');
      await Device.findOneAndUpdate({ deviceId }, { lastSeen: new Date() }, { returnDocument: 'after' });
    } catch (err) {
      logger.error(`[WS] Failed to update command log: ${err.message}`);
    }
    return;
  }
  if (event === 'SCREENSHOT_RESULT') {
    const { commandId, image } = message;
    console.log(`[WS] Screenshot result from ${deviceId} — cmd:${commandId} (${(image?.length / 1024).toFixed(0)} KB)`);
    const cb = screenshotCallbacks.get(commandId);
    if (cb) {
      clearTimeout(cb.timer);
      cb.resolve(image);
      screenshotCallbacks.delete(commandId);
    }
    try {
      await CommandLog.findOneAndUpdate({ commandId }, { status: 'SUCCESS', resultMsg: 'Screenshot captured', resolvedAt: new Date() }, { returnDocument: 'after' });
      logActivity(deviceId, 'SCREENSHOT_CAPTURED', { commandId }, null, 'websocket');
    } catch (err) {
      console.error('[WS] Failed to update command log:', err.message);
    }
    return;
  }

  if (event === 'LOCATION_UPDATE') {
    const { latitude, longitude, accuracy, provider } = message;
    logger.info(`[WS] Periodic location from ${deviceId} — ${latitude}, ${longitude} (±${accuracy}m)`);
    try {
      await Device.findOneAndUpdate(
        { deviceId },
        {
          location: { latitude, longitude, accuracy, provider, capturedAt: new Date() },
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
      await CommandLog.findOneAndUpdate({ commandId }, { status: 'SUCCESS', resultMsg: `${latitude}, ${longitude} (±${Math.round(accuracy)}m)`, resolvedAt: new Date() }, { returnDocument: 'after' });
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
      await logActivity(deviceId, activityType, meta, null, 'websocket');
      logger.info(`[WS] Activity log from ${deviceId}: ${activityType}`);
    }
    return;
  }
  logger.warn(`[WS] Unknown event from ${deviceId}: ${event}`);
};

const sendCommandToDevice = async (deviceId, command) => {
  const ws = deviceConnections.get(deviceId);
  const isOnline = ws && ws.readyState === 1;
  await CommandLog.create({
    commandId: command.commandId,
    deviceId,
    type: command.type,
    payload: command.payload,
    status: isOnline ? constants.COMMAND_STATUS.SENT : constants.COMMAND_STATUS.DEVICE_OFFLINE
  });
  if (!isOnline) return false;
  ws.send(JSON.stringify(command));
  return true;
};

const broadcastCommand = async (command) => {
  const sent = [];
  for (const [deviceId, ws] of deviceConnections.entries()) {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(command));
      sent.push(deviceId);
      CommandLog.create({
        commandId: `${command.commandId}_${deviceId}`,
        deviceId,
        type: command.type,
        payload: command.payload,
        status: constants.COMMAND_STATUS.SENT
      }).catch(() => {});
    }
  }
  return sent;
};

const getConnectedDevices = () => Array.from(deviceConnections.keys());

const waitForScreenshot = (commandId, timeoutMs = 30000) => {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      screenshotCallbacks.delete(commandId);
      resolve(null);
    }, timeoutMs);
    screenshotCallbacks.set(commandId, { resolve, timer });
  });
};

const pushPolicyToDevice = async (deviceId, commands) => {
  const ws = deviceConnections.get(deviceId);
  const isOnline = ws && ws.readyState === 1;
  const batchPayload = {
    type: 'POLICY_PUSH',
    payload: {
      commands: commands.map((cmd) => ({
        commandId: uuidv4(),
        type: cmd.type,
        payload: cmd.payload || {}
      }))
    }
  };
  const commandLogDocs = batchPayload.payload.commands.map((cmd) => ({
    commandId: cmd.commandId,
    deviceId,
    type: cmd.type,
    payload: cmd.payload,
    status: isOnline ? constants.COMMAND_STATUS.SENT : constants.COMMAND_STATUS.DEVICE_OFFLINE
  }));
  if (commandLogDocs.length > 0) {
    await CommandLog.insertMany(commandLogDocs, { ordered: false });
  }
  if (!isOnline) return false;
  ws.send(JSON.stringify(batchPayload));
  return true;
};

const wsHandler = {
  setupWebSocket,
  sendCommandToDevice,
  broadcastCommand,
  getConnectedDevices,
  waitForScreenshot,
  pushPolicyToDevice
};

export default wsHandler;
