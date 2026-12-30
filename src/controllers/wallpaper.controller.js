import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';
import PolicyGroup from '../models/PolicyGroup.js';

import { UPLOADS } from '../config/uploads.js';

const UPLOAD_DIR = path.join(UPLOADS, 'wallpapers');

// Ensure upload directory exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

/** Recognises an image by its content; the name and type sent by the browser prove nothing. */
const imageType = (b) => {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
};

// ── POST /api/web/wallpaper/upload ────────────────────────────────────────────
const uploadWallpaper = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'No file uploaded'
      });
    }

    const type = imageType(req.file.buffer);
    if (!type) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'Invalid file type — only JPEG, PNG, WebP allowed'
      });
    }
    const filename = `wallpaper_${randomUUID()}.${type}`;
    await fs.promises.writeFile(path.join(UPLOAD_DIR, filename), req.file.buffer);

    const serverUrl = process.env.SERVER_PUBLIC_URL || `http://${req.hostname}:${process.env.PORT || 3000}`;
    const wallpaperUrl = `${serverUrl}/uploads/wallpapers/${filename}`;

    logger.info(`[Wallpaper] Uploaded: ${filename} by ${req.user.userId}`);

    return res.status(constants.HTTP.CREATED).json({
      success: true,
      message: 'Wallpaper uploaded successfully',
      data: {
        filename,
        wallpaperUrl,
        size: req.file.size,
        mimetype: req.file.mimetype
      }
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/web/wallpaper/list ──────────────────────────────────────────────
const listWallpapers = async (req, res, next) => {
  try {
    const serverUrl = process.env.SERVER_PUBLIC_URL || `http://${req.hostname}:${process.env.PORT || 3000}`;

    const files = fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f)) : [];

    const wallpapers = files.map((filename) => {
      const filePath = path.join(UPLOAD_DIR, filename);
      const stats = fs.statSync(filePath);
      return {
        filename,
        wallpaperUrl: `${serverUrl}/uploads/wallpapers/${filename}`,
        size: stats.size,
        uploadedAt: stats.birthtime
      };
    });

    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { total: wallpapers.length, wallpapers }
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/web/wallpaper/delete ────────────────────────────────────────────
const deleteWallpaper = async (req, res, next) => {
  try {
    const { filename } = req.body;

    // Prevent path traversal
    const safeName = path.basename(filename);
    const filePath = path.join(UPLOAD_DIR, safeName);

    if (!fs.existsSync(filePath)) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'Wallpaper file not found'
      });
    }

    const policies = await PolicyGroup.find({ isdeleted: false, 'commands.type': 'SET_WALLPAPER' }).select('name commands').lean();
    const users = policies.filter((p) => p.commands.some((c) => c.type === 'SET_WALLPAPER' && String(c.payload?.url).endsWith(`/${safeName}`)));
    if (users.length) {
      return res.status(constants.HTTP.CONFLICT).json({
        success: false,
        message: `Still used by: ${users.map((p) => p.name).join(', ')}. Choose another wallpaper there first.`
      });
    }

    fs.unlinkSync(filePath);
    logger.info(`[Wallpaper] Deleted: ${safeName} by ${req.user.userId}`);

    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Wallpaper deleted successfully'
    });
  } catch (err) {
    next(err);
  }
};

export default {
  uploadWallpaper,
  listWallpapers,
  deleteWallpaper
};
