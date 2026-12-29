import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const commandEntrySchema = new mongoose.Schema(
  {
    type: { type: String, required: true, trim: true },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { _id: false }
);

const devicePolicySchema = new mongoose.Schema(
  {
    devicePolicyId: { type: String, required: true, default: uuid, trim: true },
    deviceId: { type: String, ref: 'device', required: true, trim: true },
    studentId: { type: String, ref: 'student', required: false, default: null },
    policyGroupId: { type: String, ref: 'policygroup', required: true, trim: true },
    commands: { type: [commandEntrySchema], default: [] },
    lastAppliedAt: { type: Date, default: null },
    appliedBy: { type: String, default: null },
    applyStatus: {
      type: String,
      enum: ['PENDING', 'PARTIAL', 'APPLIED', 'FAILED'],
      default: 'PENDING'
    },
    // What the tablet answered to each command of the last delivery
    results: { type: [new mongoose.Schema({ commandId: String, type: { type: String }, status: String, message: String }, { _id: false })], default: [] },
    isdeleted: { type: Boolean, default: false }
  },
  { timestamps: true }
);

devicePolicySchema.index({ devicePolicyId: 1, isdeleted: 1 });
devicePolicySchema.index({ deviceId: 1, isdeleted: 1 });
devicePolicySchema.index({ studentId: 1, isdeleted: 1 });
devicePolicySchema.index({ policyGroupId: 1, isdeleted: 1 });
// devicePolicySchema.index({ deviceId: 1, policyGroupId: 1 }, { unique: true });
devicePolicySchema.index(
  { deviceId: 1, policyGroupId: 1 },
  {
    unique: true,
    partialFilterExpression: { isdeleted: false }
  }
);

const DevicePolicy = mongoose.model('devicepolicy', devicePolicySchema);

export default DevicePolicy;
