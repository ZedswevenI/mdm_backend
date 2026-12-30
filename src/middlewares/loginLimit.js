import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

// Counts failed logins only, per account and address, so one attacker cannot block other users
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${req.body.email.toLowerCase()}|${ipKeyGenerator(req.ip)}`,
  message: { success: false, message: 'Too many failed logins. Try again in 15 minutes.' }
});

/** The same for passwords and codes entered while signed in. */
export const codeLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.userId,
  message: { success: false, message: 'Too many failed tries. Try again in 15 minutes.' }
});

export default loginLimit;
