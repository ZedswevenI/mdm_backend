import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    label: { type: String, default: '' },
    // Set to give an existing tablet record (and its student) a proper identity
    deviceId: { type: String, default: null },
    maxUses: { type: Number, required: true },
    uses: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    createdBy: { type: String, required: true }
  },
  { timestamps: true }
);

export default mongoose.model('enrollmenttoken', schema);
