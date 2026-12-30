import mongoose from 'mongoose';

/** What staff did in the dashboard. Entries are only ever added: nothing in this server changes or deletes them. */
const staffLogSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  userId: { type: String, required: true },
  name: String,
  role: String,
  action: { type: String, required: true },
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
  result: { type: String, enum: ['done', 'refused', 'failed'], required: true },
  ip: String
});
staffLogSchema.index({ at: -1 });
staffLogSchema.index({ userId: 1, at: -1 });
staffLogSchema.index({ action: 1, at: -1 });

export default mongoose.model('stafflog', staffLogSchema);
