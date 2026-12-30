import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const REPO = fileURLToPath(new URL('../../uploads', import.meta.url));

/** Uploaded wallpapers. On hosts that forget files between deployments, point UPLOADS_PATH to a volume. */
export const UPLOADS = path.resolve(process.env.UPLOADS_PATH || REPO);

/** The school's standard wallpaper, the same picture that is inside the tablet app. It comes with the code. */
export const STANDARD_WALLPAPER = 'wallpaper_20eb1b2b-77df-449e-a350-217d9183a9a6.jpg';

/** Puts it where the dashboard looks, also when the uploads are kept somewhere else. */
export const addStandardWallpaper = (folder = path.join(UPLOADS, 'wallpapers')) => {
  const [from, to] = [path.join(REPO, 'wallpapers', STANDARD_WALLPAPER), path.join(folder, STANDARD_WALLPAPER)];
  if (fs.existsSync(to) || !fs.existsSync(from)) return false;
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(from, to);
  return true;
};
