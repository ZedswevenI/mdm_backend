import { randomUUID } from 'crypto';
import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    examId: { type: String, required: true, unique: true, default: randomUUID },
    title: { type: String, required: true, trim: true },
    batches: { type: [String], required: true },
    packageName: { type: String, required: true },
    extraPackages: { type: [String], default: [] },
    websites: { type: [String], default: [] },
    // Students may enter this many minutes before the start
    entryMinutes: { type: Number, default: 15 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    // From startsAt on, nothing but the exam is available
    mandatory: { type: Boolean, default: true },
    // The exam app may end the exam early, once the student has submitted
    appMayFinish: { type: Boolean, default: true },
    minBattery: { type: Number, default: 20 },
    blockCamera: { type: Boolean, default: true },
    blockBluetooth: { type: Boolean, default: true },
    status: { type: String, enum: ['scheduled', 'cancelled'], default: 'scheduled' },
    createdBy: { type: String, required: true }
  },
  { timestamps: true }
);
schema.index({ batches: 1, status: 1, endsAt: 1 });

export default mongoose.model('exam', schema);
