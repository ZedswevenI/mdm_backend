import { v4 as uuidv4 } from 'uuid';
import wsHandler from '../helpers/wsHandler.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import PendingCommand from '../models/PendingCommand.js';

const refuse = (res, status, message) => {
  res.status(status).json({ success: false, message });
  return true;
};

// APKs are installed silently, so an address that can be altered on the way is refused
const badInstall = (type, payload, res) => {
  if (type !== 'INSTALL_APP') return false;
  try {
    if (new URL(payload.url).protocol === 'https:') return false;
  } catch {
    // not an address at all
  }
  return refuse(res, constants.HTTP.UNPROCESSABLE_ENTITY, 'INSTALL_APP needs an https address');
};

const sendCommand = async (req, res, next) => {
  try {
    const { deviceId, type, payload = {} } = req.body;
    if (!constants.VALID_COMMANDS.includes(type)) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: constants.MESSAGES.INVALID_COMMAND,
        validCommands: constants.VALID_COMMANDS
      });
    }
    if (req.user.role === constants.ROLES.OPERATOR && !constants.OPERATOR_COMMANDS.includes(type)) return refuse(res, constants.HTTP.FORBIDDEN, constants.MESSAGES.FORBIDDEN);
    if (badInstall(type, payload, res)) return;
    if (type === 'MESSAGE') {
      if (typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 300) return refuse(res, constants.HTTP.UNPROCESSABLE_ENTITY, 'Write a message of at most 300 characters');
      if (!(await wsHandler.hasIdentity(deviceId))) return refuse(res, constants.HTTP.CONFLICT, 'This tablet still has the old app, which cannot show messages');
    }
    if (!constants.SIGNED_COMMANDS[type] && (await wsHandler.hasIdentity(deviceId))) return refuse(res, constants.HTTP.CONFLICT, 'This is set by the tablet\'s policy and cannot be sent as a command');
    const command = { commandId: uuidv4(), type, payload };
    const sent = await wsHandler.sendCommandToDevice(deviceId, command, req.user.userId);
    if (!sent && type !== 'REQUEST_SCREENSHOT' && constants.SIGNED_COMMANDS[type] && (await wsHandler.hasIdentity(deviceId))) {
      logger.info(`[CMD] ${type} waits for device ${deviceId}, by ${req.user.userId}`);
      return res.status(constants.HTTP.OK).json({ success: true, data: { commandId: command.commandId, waitsMinutes: constants.SIGNED_COMMANDS[type] } });
    }
    if (!sent) {
      return res.status(constants.HTTP.SERVICE_UNAVAILABLE).json({
        success: false,
        message: constants.MESSAGES.DEVICE_OFFLINE,
        commandId: command.commandId
      });
    }
    logger.info(`[CMD] Sent ${type} to device ${deviceId} by ${req.user.userId}`);

    if (type === 'REQUEST_SCREENSHOT') {
      const { image, error } = await wsHandler.waitForScreenshot(command.commandId, deviceId);
      if (error) return refuse(res, constants.HTTP.SERVICE_UNAVAILABLE, error);
      if (!image) {
        return res.status(constants.HTTP.REQUEST_TIMEOUT).json({
          success: false,
          message: 'Screenshot timed out — device did not respond in 30s',
          commandId: command.commandId
        });
      }
      return res.status(constants.HTTP.OK).json({
        success: true,
        data: { commandId: command.commandId, image }
      });
    }

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { commandId: command.commandId }
    });
  } catch (err) {
    next(err);
  }
};

const broadcastCommand = async (req, res, next) => {
  try {
    const { type, payload = {}, expiryDays = 7 } = req.body;
    if (!constants.VALID_COMMANDS.includes(type)) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: constants.MESSAGES.INVALID_COMMAND,
        validCommands: constants.VALID_COMMANDS
      });
    }
    if (constants.NEVER_BROADCAST.includes(type)) return refuse(res, constants.HTTP.FORBIDDEN, `${type} can only be sent to one tablet at a time`);
    if (badInstall(type, payload, res)) return;
    const expiresAt = new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000);
    const command = { commandId: uuidv4(), type, payload };
    const { sent, offlineQueued } = await wsHandler.broadcastCommand(command, expiresAt, req.user.userId);
    logger.info(`[CMD] Broadcast ${type} by ${req.user.userId} — sent: ${sent.length}, offline queued: ${offlineQueued}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        commandId: command.commandId,
        sentTo: sent,
        sentCount: sent.length,
        offlineQueued,
        expiresAt
      }
    });
  } catch (err) {
    next(err);
  }
};

const getPendingStatus = async (req, res, next) => {
  try {
    const { deviceId } = req.body;
    const filter = {};
    if (deviceId) filter.deviceId = deviceId;

    // Mark expired before querying
    await PendingCommand.updateMany({ ...filter, status: 'PENDING', expiresAt: { $lte: new Date() } }, { status: 'EXPIRED' });

    const summary = await PendingCommand.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 } } }]);

    const recent = await PendingCommand.find(filter).sort({ createdAt: -1 }).limit(50).lean();

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { summary, recent }
    });
  } catch (err) {
    next(err);
  }
};

export default {
  sendCommand,
  broadcastCommand,
  getPendingStatus
};
