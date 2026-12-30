import express, { json, urlencoded } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import http from 'http';
import cookieParser from 'cookie-parser';
import { WebSocketServer } from 'ws';
import connectDB from './src/config/connect.js';
import checkConfig from './src/config/check.js';
import { UPLOADS, addStandardWallpaper } from './src/config/uploads.js';
import errorHandler from './src/middlewares/errorHandler.js';
import logger from './src/helpers/logger.js';
import wsHandler from './src/helpers/wsHandler.js';
import webRoutes from './src/routes/web/index.routes.js';
import mobileRoutes from './src/routes/mobile/index.routes.js';
import { deviceRoutes } from './src/device/routes.js';
import { authorizeSocket } from './src/device/auth.js';
import extRoutes from './src/routes/ext/index.routes.js';
import mongoose from 'mongoose';
import Device from './src/models/Device.js';
import { startHistoryCleanup } from './src/helpers/historyCleanup.js';

dotenv.config();
checkConfig();

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  next();
});
// Number of reverse proxies in front of the server, so req.ip is the real client
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const parsed = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const devDefaults = ['http://localhost:4200', 'http://127.0.0.1:4200'];
const allowedOrigins = parsed.length ? parsed : process.env.NODE_ENV === 'production' ? [] : devDefaults;

const corsOptionsDelegate = (req, callback) => {
  const origin = req.header('Origin');
  if (!origin) return callback(null, { origin: false });
  const isAllowed = allowedOrigins.some((o) => o === origin);
  if (isAllowed) {
    return callback(null, {
      origin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']
    });
  }
  return callback(null, { origin: false });
};
app.use(cors(corsOptionsDelegate));
app.use(cookieParser());
app.use(json());
app.use(urlencoded({ extended: true }));
app.use((req, res, next) => {
  if (req.method === 'OPTIONS') return cors(corsOptionsDelegate)(req, res, () => res.sendStatus(204));
  next();
});

app.use('/uploads', express.static(UPLOADS));
app.use('/api/web/', webRoutes);
app.use('/api/mob/', mobileRoutes);
app.use('/api/ext/', extRoutes);
app.use('/api/v2/device', deviceRoutes);
app.get('/health', (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'database unavailable', environment: process.env.APP_ENV || 'default', time: new Date().toISOString() });
});
app.use(errorHandler);

const wss = new WebSocketServer({
  server,
  maxPayload: 10 * 1024 * 1024, // screenshots are the largest message
  verifyClient: ({ req }, done) => {
    authorizeSocket(req).then(
      (ok) => done(ok, 401),
      () => done(false, 503)
    );
  }
});

// Prevent unhandled 'error' event on the WebSocketServer from crashing the process
wss.on('error', (err) => {
  logger.error(`[WSS] Server error: ${err.message}`);
});

wsHandler.setupWebSocket(wss);

// ── Global safety nets ────────────────────────────────────────────────────────
// Catches async promise rejections that escaped all try-catch blocks
process.on('unhandledRejection', (reason) => {
  logger.error(`[Process] Unhandled rejection: ${reason?.stack || reason}`);
});

// Catches synchronous exceptions that escaped all try-catch blocks
process.on('uncaughtException', (err) => {
  logger.error(`[Process] Uncaught exception: ${err.stack || err.message}`);
  // Give logger time to flush, then exit — the process is in an unknown state
  setTimeout(() => process.exit(1), 500);
});

// Sent before a new version starts: finish requests, then let tablets reconnect by themselves
const stop = () => {
  logger.info('[Process] Stopping');
  server.close(() => mongoose.disconnect().finally(() => process.exit(0)));
  wss.clients.forEach((ws) => ws.close(1001, 'Server restarting'));
  setTimeout(() => process.exit(0), 10000).unref();
};
// pm2 sends SIGINT, other hosts SIGTERM
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

connectDB().then(async () => {
  // Nobody is connected yet, whatever was written before the last stop
  await Device.updateMany({ connected: true }, { connected: false });
  startHistoryCleanup();
  try {
    if (addStandardWallpaper()) logger.info('[Wallpaper] Standard wallpaper added');
  } catch (err) {
    logger.error(`[Wallpaper] Standard wallpaper not added: ${err.message}`);
  }
  server.listen(PORT, HOST, () => {
    logger.info(`Z7i MDM Backend running on http://${HOST}:${PORT}`);
    logger.info(`WebSocket endpoint : ws://${HOST}:${PORT}/ws/:deviceId`);
    logger.info(`Web API            : http://${HOST}:${PORT}/api/web`);
    logger.info(`Mobile API         : http://${HOST}:${PORT}/api/mob`);
  });
});

export default app;
