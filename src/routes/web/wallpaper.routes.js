import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import wallpaperController from '../../controllers/wallpaper.controller.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOAD_DIR = path.join(__dirname, '../../../uploads/wallpapers');

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `wallpaper_${uuidv4()}${ext}`);
  }
});

const upload = multer({ storage });

const routes = Router();

routes.post('/upload', validatetoken, authorise('super_admin', 'admin'), upload.single('wallpaper'), wallpaperController.uploadWallpaper);
routes.post('/list', validatetoken, wallpaperController.listWallpapers);
routes.post('/delete', validatetoken, authorise('super_admin', 'admin'), wallpaperController.deleteWallpaper);

routes.use('/', (req, res) => res.json({ message: 'Inside Wallpaper routes' }));

export default routes;
