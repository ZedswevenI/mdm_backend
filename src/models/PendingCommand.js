import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const pendingCommandSchema = new mongoose.Schema(
  {
    pendingId: { type: String, required: true, default: uuid, trim: true },
    commandId: { type: String, required: true, trim: true },
    deviceId: { type: String, required: true, trim: true },
    type: { type: String, required: true, trim: true },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    source: { type: String, enum: ['broadcast', 'direct'], default: 'broadcast' },
    status: { type: String, enum: ['PENDING', 'DELIVERED', 'EXPIRED'], default: 'PENDING' },
    expiresAt: { type: Date, required: true },
    deliveredAt: { type: Date, default: null }
  },
  { timestamps: true }
);

pendingCommandSchema.index({ deviceId: 1, status: 1 });
pendingCommandSchema.index({ commandId: 1 });
pendingCommandSchema.index({ status: 1, expiresAt: 1 });
pendingCommandSchema.index({ createdAt: -1 });

const PendingCommand = mongoose.model('pendingcommand', pendingCommandSchema);

export default PendingCommand;
