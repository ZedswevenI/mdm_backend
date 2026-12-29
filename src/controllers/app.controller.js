import WhitelistedApp from '../models/whitelistedapp.model.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import escapeRegex from '../helpers/escapeRegex.js';

// ── POST /api/web/apps/create ────────────────────────────────────────────────
const createApp = async (req, res, next) => {
  try {
    const { appName, packageName, appUrl = '' } = req.body;

    const existing = await WhitelistedApp.findOne({ packageName: packageName.trim(), isdeleted: false });
    if (existing) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: `Package name "${packageName}" already exists in catalog`
      });
    }

    // An app that was removed before comes back as a new entry; the package name can only exist once
    await WhitelistedApp.deleteOne({ packageName: packageName.trim(), isdeleted: true });
    const app = await WhitelistedApp.create({
      appName: appName.trim(),
      packageName: packageName.trim(),
      appUrl: appUrl.trim(),
      createdBy: req.user.userId
    });

    logger.info(`[Apps] Created: ${packageName}`);
    return res.status(constants.HTTP.CREATED).json({
      success: true,
      message: 'App added to catalog',
      data: app
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/web/apps/list ──────────────────────────────────────────────────
const listApps = async (req, res, next) => {
  try {
    const { search } = req.body;
    const filter = { isdeleted: false };

    if (search) {
      filter.$or = [{ appName: { $regex: escapeRegex(search), $options: 'i' } }, { packageName: { $regex: escapeRegex(search), $options: 'i' } }];
    }

    const apps = await WhitelistedApp.find(filter).sort({ appName: 1 });
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { total: apps.length, apps }
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/web/apps/update ────────────────────────────────────────────────
const updateApp = async (req, res, next) => {
  try {
    const { appId, appName, packageName, appUrl } = req.body;

    const app = await WhitelistedApp.findOne({ appId, isdeleted: false });
    if (!app) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'App not found'
      });
    }

    // Check duplicate package if changing it
    if (packageName && packageName !== app.packageName) {
      const dup = await WhitelistedApp.findOne({
        packageName: packageName.trim(),
        isdeleted: false,
        appId: { $ne: appId }
      });
      if (dup) {
        return res.status(constants.HTTP.BAD_REQUEST).json({
          success: false,
          message: `Package name "${packageName}" already exists`
        });
      }
    }

    if (appName !== undefined) app.appName = appName.trim();
    if (packageName !== undefined && packageName.trim() !== app.packageName) {
      await WhitelistedApp.deleteOne({ packageName: packageName.trim(), isdeleted: true });
      app.packageName = packageName.trim();
      // Another app: nothing known about the old one counts for it
      Object.assign(app, { sha256: null, signerSha256: null, examApp: false, clearOnUpdate: false });
    }
    if (appUrl !== undefined && appUrl.trim() !== app.appUrl) {
      app.appUrl = appUrl.trim();
      // Another file: tablets must not install it until it has been checked
      app.sha256 = null;
    }
    app.updatedBy = req.user.userId;
    await app.save();

    logger.info(`[Apps] Updated: ${app.packageName}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'App updated',
      data: app
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/web/apps/delete ────────────────────────────────────────────────
const deleteApp = async (req, res, next) => {
  try {
    const { appId } = req.body;

    const app = await WhitelistedApp.findOne({ appId, isdeleted: false });
    if (!app) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'App not found'
      });
    }

    app.isdeleted = true;
    app.updatedBy = req.user.userId;
    await app.save();

    logger.info(`[Apps] Deleted: ${app.packageName}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'App removed from catalog'
    });
  } catch (err) {
    next(err);
  }
};

export default { createApp, listApps, updateApp, deleteApp };
