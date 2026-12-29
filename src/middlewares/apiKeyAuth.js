import { createHash, timingSafeEqual } from 'crypto';
import dotenv from 'dotenv';
dotenv.config();

const digest = (text) => createHash('sha256').update(text).digest();

const apiKeyAuth = (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) {
    return res.status(401).json({
      success: false,
      message: 'Missing x-api-key header'
    });
  }
  const expected = process.env.EXTERNAL_API_KEY;
  if (!expected || !timingSafeEqual(digest(apiKey), digest(expected))) {
    return res.status(401).json({
      success: false,
      message: 'Invalid API key'
    });
  }
  next();
};

export default apiKeyAuth;
