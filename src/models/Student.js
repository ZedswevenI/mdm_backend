import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const studentSchema = new mongoose.Schema(
  {
    studentId: { type: String, required: true, default: uuid, trim: true },
    enrollmentNumber: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: false,
      lowercase: true,
      trim: true,
      default: null
    },
    phone: { type: String, trim: true, default: null },
    batchId: { type: String, ref: 'batch', required: true, trim: true },
    isActive: { type: Boolean, default: true },
    tabAccessEnabled: { type: Boolean, default: true },
    deviceId: { type: String, ref: 'device', default: null },
    deviceAssignedAt: { type: Date, default: null },
    missingFromIms: { type: Boolean, default: false },
    lastSyncedAt: { type: Date, default: null },
    syncSource: { type: String, default: 'manual', trim: true },
    isdeleted: { type: Boolean, default: false },
    createdBy: { type: String, default: null },
    updatedBy: { type: String, default: null }
  },
  { timestamps: true }
);

studentSchema.index({ studentId: 1, isdeleted: 1 });
studentSchema.index({ batchId: 1, isdeleted: 1 });
studentSchema.index({ deviceId: 1, isdeleted: 1 });
studentSchema.index({ isActive: 1, isdeleted: 1 });
studentSchema.index({ batchId: 1, isActive: 1, isdeleted: 1 });

const Student = mongoose.model('student', studentSchema);

export default Student;
