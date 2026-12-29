import mongoose from 'mongoose';

// "Start this app fresh": tablets delete the app's data once, also those that were offline
const schema = new mongoose.Schema(
  {
    packageName: { type: String, required: true },
    // Empty: every tablet
    batches: { type: [String], default: [] },
    createdBy: { type: String, required: true }
  },
  { timestamps: true }
);
schema.index({ packageName: 1, createdAt: -1 });

export default mongoose.model('apprefresh', schema);
