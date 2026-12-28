import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const batchSchema = new mongoose.Schema(
  {
    batchId: { type: String, required: true, default: uuid, trim: true },
    batchName: { type: String, required: true, trim: true },
    batchCode: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true },
    isdeleted: { type: Boolean, default: false },
    createdBy: { type: String, default: null },
    updatedBy: { type: String, default: null }
  },
  { timestamps: true }
);

batchSchema.index({ batchId: 1, isdeleted: 1 });
batchSchema.index({ batchName: 1, isdeleted: 1 });
batchSchema.index({ isActive: 1, isdeleted: 1 });

const Batch = mongoose.model('batch', batchSchema);

export default Batch;
