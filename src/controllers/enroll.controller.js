import QRCode from 'qrcode';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import AdmZip from 'adm-zip';
import forge from 'node-forge';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APK_PATH = path.join(__dirname, '../../apk/suguna-mdm.apk');

const tryV1Cert = (apkPath) => {
  try {
    const zip = new AdmZip(apkPath);
    const sigEntry = zip.getEntries().find((e) => e.entryName.startsWith('META-INF/') && /\.(RSA|DSA|EC)$/i.test(e.entryName));
    if (!sigEntry) return null;
    const p7Asn1 = forge.asn1.fromDer(forge.util.createBuffer(sigEntry.getData()));
    const p7 = forge.pkcs7.messageFromAsn1(p7Asn1);
    const cert = p7.certificates[0];
    const certDer = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
    const sha256 = crypto.createHash('sha256').update(Buffer.from(certDer, 'binary')).digest('base64');
    return sha256.replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  } catch {
    return null;
  }
};

const tryV2V3Cert = (apkBuffer) => {
  const EOCD_SIG = 0x06054b50;
  let eocdPos = -1;
  for (let i = apkBuffer.length - 22; i >= Math.max(0, apkBuffer.length - 0xffff - 22); i--) {
    if (apkBuffer.readUInt32LE(i) === EOCD_SIG) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('Not a valid ZIP/APK');
  const cdOffset = apkBuffer.readUInt32LE(eocdPos + 16);
  if (cdOffset < 24) throw new Error('APK too small to contain signing block');
  const magic = apkBuffer.slice(cdOffset - 16, cdOffset).toString('ascii');
  if (magic !== 'APK Sig Block 42') throw new Error('APK Signing Block not found');
  const blockSizeValue = Number(apkBuffer.readBigUInt64LE(cdOffset - 24));
  const blockStart = cdOffset - 8 - blockSizeValue;
  let pos = blockStart + 8;
  const pairsEnd = cdOffset - 24;
  while (pos < pairsEnd) {
    const pairLen = Number(apkBuffer.readBigUInt64LE(pos));
    pos += 8;
    const id = apkBuffer.readUInt32LE(pos);
    const valueStart = pos + 4;
    pos += pairLen;
    if (id === 0x7109871a || id === 0xf05368c0) {
      return extractCertFromSigValue(apkBuffer, valueStart);
    }
  }
  throw new Error('No V2/V3 signature found in signing block');
};

const extractCertFromSigValue = (buf, start) => {
  let pos = start;
  pos += 4;
  pos += 4;
  const signedDataLen = buf.readUInt32LE(pos);
  pos += 4;
  const digestsLen = buf.readUInt32LE(pos);
  pos += 4;
  pos += digestsLen;
  pos += 4;
  const certLen = buf.readUInt32LE(pos);
  pos += 4;
  const certDer = buf.slice(pos, pos + certLen);
  const sha256 = crypto.createHash('sha256').update(certDer).digest('base64');
  return sha256.replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
};

const getSignatureChecksum = (apkPath) => {
  const v1 = tryV1Cert(apkPath);
  if (v1) return v1;
  const apkBuffer = fs.readFileSync(apkPath);
  return tryV2V3Cert(apkBuffer);
};

const buildPayload = (serverUrl, certChecksum) => {
  const payload = {
    'android.app.extra.PROVISIONING_MODE': 'fully_managed_device',
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': 'com.suguna.mdm/.admin.MdmDeviceAdminReceiver',
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': `${serverUrl}/api/mob/enroll/apk`,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': certChecksum,
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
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
        message: 'APK not found. Copy suguna-mdm.apk into the /apk folder.'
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
    const payload = buildPayload(serverUrl, certChecksum);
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
      data: { certChecksum, payload: buildPayload(serverUrl, certChecksum) }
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
    return res.download(APK_PATH, 'suguna-mdm.apk');
  } catch (err) {
    next(err);
  }
};

export default {
  getQrCode,
  getQrData,
  downloadApk
};
