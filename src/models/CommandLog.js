import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const commandLogSchema = new mongoose.Schema(
  {
    commandId: { type: String, required: true, unique: true, default: uuid, trim: true },
    deviceId: { type: String, required: true, trim: true },
    type: { type: String, required: true, trim: true },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ['SENT', 'SUCCESS', 'FAILURE', 'DEVICE_OFFLINE'],
      default: 'SENT'
    },
    // Set for tablets with an identity: they run commands in this order, once
    seq: { type: Number, default: null },
    expiresAt: { type: Date, default: null },
    issuedBy: { type: String, default: null },
    resultMsg: { type: String, default: '', trim: true },
    sentAt: { type: Date, default: Date.now },
    resolvedAt: { type: Date, default: null },
    isdeleted: { type: Boolean, default: false }
  },
  { timestamps: true }
);

commandLogSchema.index({ commandId: 1, isdeleted: 1 });
commandLogSchema.index({ deviceId: 1, isdeleted: 1 });
commandLogSchema.index({ deviceId: 1, status: 1, isdeleted: 1 });
commandLogSchema.index({ sentAt: -1 });

const CommandLog = mongoose.model('commandlog', commandLogSchema);

export default CommandLog;
