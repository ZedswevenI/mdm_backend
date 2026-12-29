import mongoose from 'mongoose';
import dotenv from 'dotenv';
import logger from '../helpers/logger.js';
import seedData from '../helpers/seedData.js';

dotenv.config();

// MONGO_URI, when set, overrides the Atlas parts (used for a local development database)
const MONGO_URI = process.env.MONGO_URI || `mongodb+srv://${process.env.DBUSER}:${process.env.PASSWORD}@${process.env.DBHOST}/${process.env.DATABASE}`;
const connectDB = async () => {
  try {
    if (!MONGO_URI) throw new Error('MONGO_URI is not set in .env');
    await mongoose.connect(MONGO_URI);
    logger.info(`Database Connected Successfully!!`);
    await seedData.seedAdmin();
    await seedData.seedDefaultPolicy();
  } catch (err) {
    logger.error(`Database Connected  error:", ${err}`);
    process.exit(1);
  }
};

export default connectDB;
