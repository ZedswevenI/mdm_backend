import { Router } from 'express';
import multer from 'multer';
import validate from '../../middlewares/validation.js';
import { deleteWallpaperSchema } from '../../schema/common.schema.js';
import validatetoken from '../../middlewares/auth.js';
import authorise from '../../middlewares/authorise.js';
import wallpaperController from '../../controllers/wallpaper.controller.js';

// Kept in memory until the controller has checked that it really is an image
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

const routes = Router();

routes.post('/upload', validatetoken, authorise('super_admin', 'admin'), upload.single('wallpaper'), wallpaperController.uploadWallpaper);
routes.post('/list', validatetoken, wallpaperController.listWallpapers);
routes.post('/delete', validatetoken, authorise('super_admin', 'admin'), validate(deleteWallpaperSchema), wallpaperController.deleteWallpaper);

routes.use('/', (req, res) => res.json({ message: 'Inside Wallpaper routes' }));

export default routes;
