import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const whitelistedAppSchema = new mongoose.Schema(
  {
    appId: { type: String, required: true, default: uuid, trim: true },
    appName: { type: String, required: true, trim: true },
    packageName: { type: String, required: true, trim: true, unique: true },
    appUrl: { type: String, default: '', trim: true },
    sha256: { type: String, default: null },
    signerSha256: { type: String, default: null },
    sizeBytes: { type: Number, default: null },
    // Tablets delete the app's data once after installing a new version, so nothing old is shown
    clearOnUpdate: { type: Boolean, default: false },
    // May switch the tablet to exam mode itself, when a student begins a paper
    examApp: { type: Boolean, default: false },
    checkedAt: { type: Date, default: null },
    checkedBy: { type: String, default: null },
    isdeleted: { type: Boolean, default: false },
    createdBy: { type: String, default: null },
    updatedBy: { type: String, default: null }
  },
  { timestamps: true }
);

whitelistedAppSchema.index({ appId: 1, isdeleted: 1 });
whitelistedAppSchema.index({ packageName: 1, isdeleted: 1 });

const WhitelistedApp = mongoose.model('whitelistedapp', whitelistedAppSchema);
export default WhitelistedApp;
