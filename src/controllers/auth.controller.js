import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import constants from '../helpers/constants.js';
import { sessionIsCurrent } from '../helpers/session.js';
import wsHandler from '../helpers/wsHandler.js';
import logger from '../helpers/logger.js';

const generateTokens = (user) => {
  const payload = {
    userId: user.userId,
    role: user.role
  };
  const accessToken = jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: constants.JWT_ACCESS_EXPIRY
  });
  const refreshToken = jwt.sign(payload, process.env.JWT_REFRESH_SECRET, {
    expiresIn: constants.JWT_REFRESH_EXPIRY
  });
  return { accessToken, refreshToken };
};

const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const user = await User.findOne({ email, isdeleted: false });
    if (!user) {
      return res.status(constants.HTTP.UNAUTHORIZED).json({
        success: false,
        message: 'Invalid email or password'
      });
    }
    if (!user.isActive) {
      return res.status(constants.HTTP.FORBIDDEN).json({
        success: false,
        message: 'Account is inactive. Contact support.'
      });
    }
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(constants.HTTP.UNAUTHORIZED).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    await User.findByIdAndUpdate(user._id, { lastLoginAt: new Date() });
    const { accessToken, refreshToken } = generateTokens(user);

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    logger.info(`[Auth] Login: ${user.email} (${user.role})`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: constants.MESSAGES.LOGIN_SUCCESS,
      data: {
        accessToken,
        admin: {
          userId: user.userId,
          full_name: user.full_name,
          email: user.email,
          role: user.role
        }
      }
    });
  } catch (err) {
    next(err);
  }
};

const refreshToken = async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken || req.body?.refreshToken;
    if (!token) {
      return res.status(constants.HTTP.UNAUTHORIZED).json({
        success: false,
        message: 'Refresh token missing'
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET);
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

    const { accessToken, refreshToken: newRefreshToken } = generateTokens(user);
    res.cookie('refreshToken', newRefreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    return res.status(constants.HTTP.OK).json({
      success: true,
      message: constants.MESSAGES.TOKEN_REFRESHED,
      data: { accessToken }
    });
  } catch (err) {
    next(err);
  }
};

const logout = async (req, res, next) => {
  try {
    res.clearCookie('refreshToken');
    logger.info(`[Auth] Logout: ${req.user?.email}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: constants.MESSAGES.LOGOUT_SUCCESS
    });
  } catch (err) {
    next(err);
  }
};

const getProfile = async (req, res, next) => {
  try {
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: req.user
    });
  } catch (err) {
    next(err);
  }
};

const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await User.findOne({ userId: req.user.userId, isdeleted: false });
    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(constants.HTTP.BAD_REQUEST).json({
        success: false,
        message: 'Current password is incorrect'
      });
    }
    const hashed = await bcrypt.hash(newPassword, constants.BCRYPT_ROUNDS);
    await User.findByIdAndUpdate(user._id, { password: hashed, passwordChangedAt: new Date() });
    wsHandler.disconnectUser(user.userId);
    // Every older session ends; this one continues with a new token
    const { accessToken } = generateTokens(user);
    res.clearCookie('refreshToken');
    logger.info(`[Auth] Password changed: ${user.email}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'Password changed successfully',
      data: { accessToken }
    });
  } catch (err) {
    next(err);
  }
};

export default {
  login,
  refreshToken,
  logout,
  getProfile,
  changePassword
};
