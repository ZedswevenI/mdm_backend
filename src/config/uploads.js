import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';

/** Uploaded wallpapers. On hosts that forget files between deployments, point UPLOADS_PATH to a volume. */
export const UPLOADS = path.resolve(process.env.UPLOADS_PATH || fileURLToPath(new URL('../../uploads', import.meta.url)));
