import jwt from 'jsonwebtoken';
import constants from './constants.js';

export const generateTokens = (user) => {
  const payload = { userId: user.userId, role: user.role };
  return {
    accessToken: jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: constants.JWT_ACCESS_EXPIRY }),
    refreshToken: jwt.sign(payload, process.env.JWT_REFRESH_SECRET, { expiresIn: constants.JWT_REFRESH_EXPIRY })
  };
};
