import logger from '../helpers/logger.js';

const PLACEHOLDER = /change-this|your_|placeholder|example/i;

// Stops the server instead of running with secrets anyone could guess
const checkConfig = () => {
  const { JWT_SECRET, JWT_REFRESH_SECRET } = process.env;
  const problems = [];
  for (const [name, value] of Object.entries({ JWT_SECRET, JWT_REFRESH_SECRET })) {
    if (!value) problems.push(`${name} is missing`);
    else if (value.length < 32 || PLACEHOLDER.test(value)) problems.push(`${name} must be a random value of at least 32 characters`);
  }
  if (JWT_SECRET && JWT_SECRET === JWT_REFRESH_SECRET) problems.push('JWT_SECRET and JWT_REFRESH_SECRET must be different');
  // Staging and production must never share a database
  const database = `${process.env.MONGO_URI || ''} ${process.env.DATABASE || ''}`;
  if (process.env.APP_ENV === 'staging' && (!/staging/i.test(database) || /prod/i.test(database))) problems.push('APP_ENV=staging needs a database with "staging" in its name');
  if (process.env.APP_ENV !== 'staging' && /staging/i.test(database)) problems.push('This is a staging database, but APP_ENV is not "staging"');
  if (process.env.NODE_ENV === 'production' && !process.env.DEVICE_SIGNING_KEY) problems.push('DEVICE_SIGNING_KEY is missing');
  if (!problems.length) return;
  problems.forEach((p) => logger.error(`[Config] ${p}`));
  console.error(`[Config] Server not started: ${problems.join('; ')}`);
  process.exit(1);
};

export default checkConfig;
