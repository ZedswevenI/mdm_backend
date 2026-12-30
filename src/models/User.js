import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';

const userSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, default: uuid, trim: true },
    full_name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/.+@.+\..+/, 'Please enter a valid email address.']
    },
    phone: {
      type: String,
      default: null,
      trim: true,
      match: [/^\d{10}$/, 'Please enter a valid 10-digit phone number.']
    },
    password: { type: String, required: true },
    role: {
      type: String,
      enum: ['super_admin', 'admin', 'operator'],
      default: 'operator',
      required: true
    },
    isActive: { type: Boolean, default: true },
    isdeleted: { type: Boolean, default: false },
    createdBy: { type: String, default: null },
    updatedBy: { type: String, default: null },
    passwordChangedAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    mfaEnabledAt: { type: Date, default: null },
    // Secret, spare codes and failed tries of the second login step. Never part of a normal query
    mfa: { type: mongoose.Schema.Types.Mixed, select: false }
  },
  { timestamps: true }
);

userSchema.index({ userId: 1, isdeleted: 1 });
userSchema.index({ role: 1, isActive: 1, isdeleted: 1 });
userSchema.index({ email: 1, isdeleted: 1 });

userSchema.pre('save', async function () {
  const existingEmail = await this.constructor.exists({
    email: this.email,
    _id: { $ne: this._id }
  });
  if (existingEmail) {
    const err = new Error('Email already exists');
    err.statusCode = 400;
    throw err;
  }

  // only validate phone uniqueness if phone is provided
  if (this.phone) {
    const existingPhone = await this.constructor.exists({
      phone: this.phone,
      _id: { $ne: this._id }
    });
    if (existingPhone) {
      const err = new Error('Phone number already exists');
      err.statusCode = 400;
      throw err;
    }
  }
});

const User = mongoose.model('user', userSchema);

export default User;
