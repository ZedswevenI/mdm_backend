import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import constants from '../helpers/constants.js';
import { sessionIsCurrent } from '../helpers/session.js';
import logger from '../helpers/logger.js';

const validatetoken = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;

    if (!token) {
      return res.status(constants.HTTP.UNAUTHORIZED).json({
        success: false,
        message: constants.MESSAGES.UNAUTHORIZED
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findOne({
      userId: decoded.userId,
      isActive: true,
      isdeleted: false
    }).select('-password');

    if (!user || !sessionIsCurrent(decoded, user)) {
      return res.status(constants.HTTP.UNAUTHORIZED).json({
        success: false,
        message: constants.MESSAGES.UNAUTHORIZED
      });
    }

    req.user = user;
    next();
  } catch (err) {
    logger.warn(`[Auth] Token validation failed: ${err.message}`);
    return res.status(constants.HTTP.UNAUTHORIZED).json({
      success: false,
      message: constants.MESSAGES.UNAUTHORIZED
    });
  }
};

export default validatetoken;
