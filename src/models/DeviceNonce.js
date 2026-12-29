import mongoose from 'mongoose';

const schema = new mongoose.Schema({ nonce: { type: String, required: true, unique: true }, deviceId: { type: String, required: true }, expiresAt: { type: Date, required: true } });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('devicenonce', schema);
