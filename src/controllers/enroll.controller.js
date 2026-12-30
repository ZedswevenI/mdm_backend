import QRCode from 'qrcode';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createEnrollmentToken } from '../device/staff.controller.js';
import { signerOf } from '../device/apk.js';
import EnrollmentToken from '../models/EnrollmentToken.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// On hosts that forget files between deployments, point this to a volume
const APK_PATH = process.env.APK_PATH || path.join(__dirname, '../../apk/z7i-mdm.apk');

const getSignatureChecksum = (apkPath) => signerOf(fs.readFileSync(apkPath));

// Do not change a line without scanning the code with a real tablet. A code without ALLOW_OFFLINE and MODE stopped before our app was
// downloaded (30 December 2026), probably because Android then wants to install Google's own management app first
const buildPayload = (serverUrl, certChecksum, token) => {
  const payload = {
    'android.app.extra.PROVISIONING_MODE': 'fully_managed_device',
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': 'com.z7i.mdm/.admin.MdmDeviceAdminReceiver',
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': `${serverUrl}/api/mob/enroll/apk`,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': certChecksum,
    'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { enrollment_token: token },
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': false,
    'android.app.extra.PROVISIONING_SKIP_EDUCATION_SCREENS': true,
    'android.app.extra.PROVISIONING_ALLOW_OFFLINE': true
  };
  if (process.env.WIFI_SSID) {
    payload['android.app.extra.PROVISIONING_WIFI_SSID'] = process.env.WIFI_SSID;
    payload['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = process.env.WIFI_SECURITY || 'WPA';
    if (process.env.WIFI_PASSWORD) {
      payload['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = process.env.WIFI_PASSWORD;
    }
  }
  return payload;
};

const getQrCode = async (req, res, next) => {
  try {
    const serverUrl = process.env.SERVER_PUBLIC_URL || `http://${req.hostname}:${process.env.PORT || 3000}`;
    if (!fs.existsSync(APK_PATH)) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'APK not found. Copy z7i-mdm.apk into the /apk folder.'
      });
    }
    let certChecksum;
    try {
      certChecksum = getSignatureChecksum(APK_PATH);
    } catch (err) {
      return res.status(constants.HTTP.INTERNAL_SERVER_ERROR).json({
        success: false,
        message: `Certificate read failed: ${err.message}`
      });
    }
    // One code can set up a class: 50 tablets within 2 hours. A new code withdraws the last one, in case someone photographed it
    await EnrollmentToken.updateMany({ label: 'QR code', revokedAt: null, expiresAt: { $gt: new Date() } }, { revokedAt: new Date() });
    const { token } = await createEnrollmentToken({ createdBy: req.user.userId, label: 'QR code', maxUses: 50, hours: 2 });
    const payload = buildPayload(serverUrl, certChecksum, token);
    const qrPng = await QRCode.toBuffer(JSON.stringify(payload), {
      errorCorrectionLevel: 'M',
      width: 500,
      margin: 2
    });
    res.setHeader('Content-Type', 'image/png');
    return res.send(qrPng);
  } catch (err) {
    next(err);
  }
};

const getQrData = async (req, res, next) => {
  try {
    const serverUrl = process.env.SERVER_PUBLIC_URL || `http://${req.hostname}:${process.env.PORT || 3000}`;
    if (!fs.existsSync(APK_PATH)) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: 'APK not found in /apk folder.'
      });
    }
    let certChecksum;
    try {
      certChecksum = getSignatureChecksum(APK_PATH);
    } catch (err) {
      return res.status(constants.HTTP.INTERNAL_SERVER_ERROR).json({
        success: false,
        message: err.message
      });
    }
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { certChecksum, payload: { ...buildPayload(serverUrl, certChecksum, 'only in the QR code'), 'android.app.extra.PROVISIONING_WIFI_PASSWORD': undefined } }
    });
  } catch (err) {
    next(err);
  }
};

const downloadApk = async (req, res, next) => {
  try {
    if (!fs.existsSync(APK_PATH)) {
      return res.status(constants.HTTP.NOT_FOUND).send('APK not found');
    }
    logger.info('[Enroll] APK download requested');
    return res.download(APK_PATH, 'z7i-mdm.apk');
  } catch (err) {
    next(err);
  }
};

export default {
  getQrCode,
  getQrData,
  downloadApk
};
