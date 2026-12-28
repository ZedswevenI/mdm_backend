import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import logger from './logger.js';
import constants from './constants.js';
import PolicyGroup from '../models/PolicyGroup.js';

const seedAdmin = async () => {
  try {
    const existing = await User.findOne({ isdeleted: false });
    if (existing) {
      logger.info('[Seed] Admin user already exists — skipping seed.');
      return;
    }
    const passwordHash = await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD || 'Admin@123', constants.BCRYPT_ROUNDS);
    await User.create({
      full_name: 'Super Admin',
      email: process.env.SEED_ADMIN_EMAIL || 'admin@suguna-mdm.com',
      password: passwordHash,
      role: constants.ROLES.SUPER_ADMIN,
      isActive: true,
      isdeleted: false
    });
    logger.info('[Seed] Default super admin created.');
    logger.info(`[Seed] Email   : ${process.env.SEED_ADMIN_EMAIL || 'admin@suguna-mdm.com'}`);
    logger.info(`[Seed] Password: ${process.env.SEED_ADMIN_PASSWORD || 'Admin@123'}`);
  } catch (err) {
    logger.error(`[Seed] Failed to seed admin: ${err.message}`);
  }
};

const seedDefaultPolicy = async () => {
  try {
    const existing = await PolicyGroup.findOne({ isDefault: true, isdeleted: false });
    if (existing) {
      logger.info('[Seed] Default policy already exists — skipping.');
      return;
    }
    await PolicyGroup.create({
      name: 'Default Policy',
      description: 'Auto-applied when no batch policy is assigned',
      isDefault: true,
      isActive: true,
      commands: [
        { type: 'ENABLE_WIFI', payload: {} },
        { type: 'DISABLE_MOBILE_DATA', payload: {} },
        { type: 'ENABLE_MDM_LAUNCHER', payload: {} },
        { type: 'DISABLE_STATUS_BAR', payload: {} },
        { type: 'BLOCK_USB_DEBUGGING', payload: {} },
        { type: 'BLOCK_FACTORY_RESET', payload: {} },
        { type: 'BLOCK_APP_STORES', payload: {} },
        { type: 'SET_BRIGHTNESS', payload: { level: 80 } },
        { type: 'SET_VOLUME', payload: { level: 50 } }
      ],
      batches: []
    });
    logger.info('[Seed] Default policy created.');
  } catch (err) {
    logger.error(`[Seed] Failed to seed default policy: ${err.message}`);
  }
};

const seedData = { seedAdmin, seedDefaultPolicy };

export default seedData;
