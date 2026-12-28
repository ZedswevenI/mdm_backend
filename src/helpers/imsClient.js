import logger from './logger.js';

const IMS_URL = process.env.IMS_API_URL;
const IMS_API_KEY = process.env.IMS_API_KEY;
const IMS_TENANT = process.env.IMS_TENANT_ID;
const BATCH_SIZE = Number(process.env.IMS_BATCH_SIZE) || 10;

const imsHeaders = {
  'Content-Type': 'application/json',
  'x-api-key': IMS_API_KEY
};

export const fetchAllEnrollmentNumbers = async () => {
  const res = await fetch(`${IMS_URL}/ext/student/list`, {
    method: 'POST',
    headers: imsHeaders,
    body: JSON.stringify({ tenantId: IMS_TENANT })
  });
  console.log('res,', res.body);
  if (res.status !== 200) {
    throw new Error(`IMS API 1 failed: HTTP ${res.status}`);
  }
  const json = await res.json();
  if (!json.success) {
    throw new Error(`IMS API 1 error: ${json.message}`);
  }
  return json.data;
};

export const fetchStudentProfile = async (admissionNo) => {
  const res = await fetch(`${IMS_URL}/ext/student/profile`, {
    method: 'POST',
    headers: imsHeaders,
    body: JSON.stringify({ tenantId: IMS_TENANT, admissionNo })
  });
  if (!res.ok) {
    throw new Error(`IMS API 2 failed for ${admissionNo}: HTTP ${res.status}`);
  }
  const json = await res.json();
  if (!json.success) {
    logger.warn(`[IMS] Profile not found for: ${admissionNo}`);
    return null;
  }
  return json.data;
};

export const fetchProfilesBatch = async (admissionNos) => {
  const results = [];
  for (let i = 0; i < admissionNos.length; i += BATCH_SIZE) {
    const chunk = admissionNos.slice(i, i + BATCH_SIZE);
    const profiles = await Promise.allSettled(chunk.map((no) => fetchStudentProfile(no)));
    for (const result of profiles) {
      if (result.status === 'fulfilled' && result.value) {
        results.push(result.value);
      } else if (result.status === 'rejected') {
        logger.error(`[IMS] Profile fetch failed: ${result.reason?.message}`);
      }
    }
    logger.info(`[IMS] Fetched profiles ${i + 1}–${Math.min(i + BATCH_SIZE, admissionNos.length)} of ${admissionNos.length}`);
  }

  return results;
};
