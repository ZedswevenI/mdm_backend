import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const commandEntrySchema = new mongoose.Schema(
  {
    type: { type: String, required: true, trim: true },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { _id: false }
);

const policyGroupSchema = new mongoose.Schema(
  {
    policyId: { type: String, required: true, default: uuid, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: '' },
    commands: { type: [commandEntrySchema], default: [] },
    batches: [{ type: String, ref: 'batch', default: [] }],
    isActive: { type: Boolean, default: true },
    isdeleted: { type: Boolean, default: false },
    isDefault: { type: Boolean, default: false },
    createdBy: { type: String, default: null },
    updatedBy: { type: String, default: null },
    lastAppliedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

policyGroupSchema.index({ policyId: 1, isdeleted: 1 });
policyGroupSchema.index({ name: 1, isdeleted: 1 });
policyGroupSchema.index({ batches: 1, isdeleted: 1 });
policyGroupSchema.index({ isActive: 1, isdeleted: 1 });
policyGroupSchema.index({ isDefault: 1, isActive: 1, isdeleted: 1 });

const PolicyGroup = mongoose.model('policygroup', policyGroupSchema);

export default PolicyGroup;
