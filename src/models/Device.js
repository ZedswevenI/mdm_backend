import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const deviceSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, unique: true, default: uuid, trim: true },
    deviceName: { type: String, default: 'Unknown', trim: true },
    manufacturer: { type: String, default: 'Unknown', trim: true },
    model: { type: String, default: 'Unknown', trim: true },
    androidVersion: { type: String, default: 'Unknown', trim: true },
    sdkVersion: { type: String, default: '', trim: true },
    serialNumber: { type: String, default: '', trim: true },
    batteryLevel: { type: Number, default: null },
    mdmVersion: { type: String, default: '' },
    connected: { type: Boolean, default: false },
    lastSeen: { type: Date, default: Date.now },
    registeredAt: { type: Date, default: Date.now },
    location: {
      latitude: { type: Number, default: null },
      longitude: { type: Number, default: null },
      accuracy: { type: Number, default: null },
      provider: { type: String, default: null },
      capturedAt: { type: Date, default: null }
    },
    lockStatus: { type: String, enum: ['UNLOCKED', 'SOFT_LOCK', 'HARD_LOCK'], default: 'UNLOCKED' },
    lockReason: { type: String, default: null },
    lockedAt: { type: Date, default: null },
    lockedBy: { type: String, default: null },
    isVerified: { type: Boolean, default: false },
    verifiedAt: { type: Date, default: null },
    releasedAt: { type: Date, default: null },
    isdeleted: { type: Boolean, default: false }
  },
  { timestamps: true }
);

deviceSchema.index({ deviceId: 1, isdeleted: 1 });
deviceSchema.index({ connected: 1, isdeleted: 1 });
deviceSchema.index({ lastSeen: -1, isdeleted: 1 });

const Device = mongoose.model('device', deviceSchema);

export default Device;
