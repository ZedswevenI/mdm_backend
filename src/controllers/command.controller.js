import { v4 as uuidv4 } from 'uuid';
import wsHandler from '../helpers/wsHandler.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import PendingCommand from '../models/PendingCommand.js';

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
    const command = { commandId: uuidv4(), type, payload };
    const sent = await wsHandler.sendCommandToDevice(deviceId, command);
    if (!sent) {
      return res.status(constants.HTTP.SERVICE_UNAVAILABLE).json({
        success: false,
        message: constants.MESSAGES.DEVICE_OFFLINE,
        commandId: command.commandId
      });
    }
    logger.info(`[CMD] Sent ${type} to device ${deviceId}`);

    if (type === 'REQUEST_SCREENSHOT') {
      const image = await wsHandler.waitForScreenshot(command.commandId);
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

const broadcastCommandold = async (req, res, next) => {
  try {
    const { type, payload = {} } = req.body;
    if (!constants.VALID_COMMANDS.includes(type)) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: constants.MESSAGES.INVALID_COMMAND,
        validCommands: constants.VALID_COMMANDS
      });
    }
    const command = { commandId: uuidv4(), type, payload };
    const sentTo = await wsHandler.broadcastCommandold(command);
    logger.info(`[CMD] Broadcast ${type} to ${sentTo.length} device(s)`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: {
        commandId: command.commandId,
        sentTo,
        count: sentTo.length
      }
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
    const expiresAt = new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000);
    const command = { commandId: uuidv4(), type, payload };
    const { sent, offlineQueued } = await wsHandler.broadcastCommand(command, expiresAt);
    logger.info(`[CMD] Broadcast ${type} — sent: ${sent.length}, offline queued: ${offlineQueued}`);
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
  broadcastCommandold,
  getPendingStatus
};
