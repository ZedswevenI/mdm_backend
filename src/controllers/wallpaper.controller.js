import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOAD_DIR = path.join(__dirname, '../../uploads/wallpapers');

// Ensure upload directory exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIZE_BYTES = 2 * 1024 * 1024; // 2MB

// ── POST /api/web/wallpaper/upload ────────────────────────────────────────────
const uploadWallpaper = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'No file uploaded'
      });
    }

    // Validate mime type
    if (!ALLOWED_MIME_TYPES.includes(req.file.mimetype)) {
      fs.unlinkSync(req.file.path);
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'Invalid file type — only JPEG, PNG, WebP allowed'
      });
    }

    // Validate file size
    if (req.file.size > MAX_SIZE_BYTES) {
      fs.unlinkSync(req.file.path);
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'File too large — maximum size is 2MB'
      });
    }

    const serverUrl = process.env.SERVER_PUBLIC_URL || `http://${req.hostname}:${process.env.PORT || 3000}`;
    const wallpaperUrl = `${serverUrl}/uploads/wallpapers/${req.file.filename}`;

    logger.info(`[Wallpaper] Uploaded: ${req.file.filename} by ${req.user.userId}`);

    return res.status(constants.HTTP.CREATED).json({
      success: true,
      message: 'Wallpaper uploaded successfully',
      data: {
        filename: req.file.filename,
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
