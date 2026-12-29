// Test class, students, policy and app catalogue for staging. Safe to run again.
// Needs MONGO_URI and APP_ENV=staging; refuses anything that is not a staging database.
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import checkConfig from '../src/config/check.js';
import Batch from '../src/models/Batch.js';
import PolicyGroup from '../src/models/PolicyGroup.js';
import Student from '../src/models/Student.js';
import WhitelistedApp from '../src/models/whitelistedapp.model.js';

dotenv.config();
if (process.env.APP_ENV !== 'staging') throw new Error('Only for APP_ENV=staging');
checkConfig();
await mongoose.connect(process.env.MONGO_URI);
const put = (Model, key, values) => Model.updateOne(key, { $set: values, $setOnInsert: {} }, { upsert: true, setDefaultsOnInsert: true });
await put(Batch, { batchId: 'test-class' }, { batchName: 'Test Class', batchCode: 'TEST', isActive: true, isdeleted: false });
for (let i = 1; i <= 3; i++)
  await put(Student, { enrollmentNumber: `TEST${i}` }, { studentId: `test-student-${i}`, name: `Test Student ${i}`, batchId: 'test-class', isActive: true, tabAccessEnabled: true, isdeleted: false });
// Apps that are already on most tablets, so the first test needs no APK files
const apps = [['Calculator', 'com.google.android.calculator'], ['Calculator (Samsung)', 'com.sec.android.app.popupcalculator'], ['Clock (Samsung)', 'com.sec.android.app.clockpackage']];
for (const [appName, packageName] of apps) await put(WhitelistedApp, { packageName }, { appId: `test-${packageName}`, appName, isdeleted: false });
await put(PolicyGroup, { policyId: 'test-policy' }, {
  name: 'Test classroom', batches: ['test-class'], isActive: true, isdeleted: false, isDefault: false,
  commands: [
    { type: 'ENABLE_MDM_LAUNCHER', payload: {} },
    { type: 'SET_APP_ALLOWLIST', payload: { apps: apps.map(([, packageName]) => ({ packageName, appUrl: '' })) } },
    { type: 'SET_WEBSITES', payload: { allowed: ['ncert.nic.in', 'wikipedia.org'] } }
  ]
});
console.log('Staging data ready: class "Test Class", students TEST1 to TEST3, policy "Test classroom"');
await mongoose.disconnect();
