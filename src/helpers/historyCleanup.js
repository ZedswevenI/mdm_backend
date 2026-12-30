import DeviceActivityLog from '../models/DeviceAcitivity.model.js';
import logger from './logger.js';

const DAY_MS = 86400000;
const BATCH = 5000;
/** How many days the tablets' history is kept. Everything is kept unless the school sets a number: deleting cannot be undone. */
const keepDays = () => {
  const days = Number(process.env.HISTORY_DAYS || 0);
  return Number.isFinite(days) && days > 0 ? Math.max(days, 7) : 0;
};
const hourInIndia = () => new Date(Date.now() + 5.5 * 3600000).getUTCHours();
export const isNight = (hour = hourInIndia()) => hour >= 1 && hour < 5;

/** Deletes in small steps with pauses, so that nobody notices. Returns how many entries were deleted. */
export const deleteOldHistory = async (goOn = isNight, pauseMs = 400) => {
  const days = keepDays();
  if (!days) return 0;
  const before = new Date(Date.now() - days * DAY_MS);
  let deleted = 0;
  while (goOn()) {
    const old = await DeviceActivityLog.find({ createdAt: { $lt: before } }).sort({ createdAt: 1 }).limit(BATCH).select('_id').lean();
    if (!old.length) break;
    deleted += (await DeviceActivityLog.deleteMany({ _id: { $in: old.map((d) => d._id) } })).deletedCount;
    await new Promise((r) => setTimeout(r, pauseMs));
  }
  if (deleted) logger.info(`[History] ${deleted} entries older than ${days} days deleted`);
  return deleted;
};

let running = false;
export const startHistoryCleanup = () => {
  setInterval(() => {
    if (running || !isNight()) return;
    running = true;
    deleteOldHistory().catch((err) => logger.error(`[History] ${err.message}`)).finally(() => (running = false));
  }, 30 * 60000).unref();
};
