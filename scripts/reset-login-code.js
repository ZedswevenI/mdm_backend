// When an administrator has lost the phone and all spare codes, and no super admin can help:
//   npm run reset-login-code -- admin@example.com
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from '../src/config/connect.js';
import User from '../src/models/User.js';
import StaffLog from '../src/models/StaffLog.js';

dotenv.config();
const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error('Whose? npm run reset-login-code -- admin@example.com');
  process.exit(1);
}
await connectDB();
const user = await User.findOneAndUpdate({ email, isdeleted: false }, { $set: { mfaEnabledAt: null }, $unset: { mfa: 1 } });
if (user) await StaffLog.create({ userId: 'server', name: 'On the server', action: 'LOGIN_CODE_RESET', details: { userId: user.userId }, result: 'done' });
console.log(user ? `Done. ${email} can sign in with the password and set up a new phone.` : `No account with the address ${email}.`);
await mongoose.disconnect();
process.exit(user ? 0 : 1);
