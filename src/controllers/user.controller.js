import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import constants from '../helpers/constants.js';
import wsHandler from '../helpers/wsHandler.js';
import logger from '../helpers/logger.js';

// Only a super admin may create, change or deactivate a super admin
const forbidden = (req, res, target, message = constants.MESSAGES.FORBIDDEN) => {
  if (target !== constants.ROLES.SUPER_ADMIN || req.user.role === constants.ROLES.SUPER_ADMIN) return false;
  res.status(constants.HTTP.FORBIDDEN).json({ success: false, message });
  return true;
};
const ownAccount = (req, res, userId) => {
  if (userId !== req.user.userId) return false;
  res.status(constants.HTTP.BAD_REQUEST).json({ success: false, message: 'You cannot change your own role or access' });
  return true;
};

const createUser = async (req, res, next) => {
  try {
    const { full_name, email, phone, password, role } = req.body;
    if (forbidden(req, res, role)) return;
    const hashed = await bcrypt.hash(password, constants.BCRYPT_ROUNDS);
    const user = new User({
      full_name,
      email,
      phone,
      password: hashed,
      role,
      createdBy: req.user.userId
    });
    await user.save();
    logger.info(`[User] Created: ${email} by ${req.user.email}`);
    return res.status(constants.HTTP.CREATED).json({
      success: true,
      message: 'User created successfully',
      data: {
        userId: user.userId,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role
      }
    });
  } catch (err) {
    next(err);
  }
};

const listUsers = async (req, res, next) => {
  try {
    const { role, isActive } = req.body;
    const filter = { isdeleted: false };
    if (role) filter.role = role;
    if (isActive !== undefined) filter.isActive = isActive;
    const users = await User.find(filter).select('-password').sort({ createdAt: -1 });
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { total: users.length, users }
    });
  } catch (err) {
    next(err);
  }
};

const viewUser = async (req, res, next) => {
  try {
    const { userId } = req.body;
    const user = await User.findOne({ userId, isdeleted: false }).select('-password');
    if (!user) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: user
    });
  } catch (err) {
    next(err);
  }
};

const updateUser = async (req, res, next) => {
  try {
    const { userId, full_name, email, phone, role } = req.body;
    const user = await User.findOne({ userId, isdeleted: false });
    if (!user) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    if (forbidden(req, res, user.role)) return;
    if (role && role !== user.role && ownAccount(req, res, userId)) return;
    if (full_name) user.full_name = full_name;
    if (email) user.email = email;
    if (phone) user.phone = phone;
    if (role) user.role = role;
    user.updatedBy = req.user.userId;
    await user.save();
    logger.info(`[User] Updated: ${user.email}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: 'User updated successfully',
      data: {
        userId: user.userId,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role
      }
    });
  } catch (err) {
    next(err);
  }
};

const toggleUser = async (req, res, next) => {
  try {
    const { userId, isActive } = req.body;
    const user = await User.findOne({ userId, isdeleted: false });
    if (!user) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    if (forbidden(req, res, user.role) || ownAccount(req, res, userId)) return;
    user.isActive = isActive;
    user.updatedBy = req.user.userId;
    await user.save();
    if (!isActive) wsHandler.disconnectUser(userId);
    logger.info(`[User] Toggled: ${user.email} → isActive=${isActive}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: `User ${isActive ? 'activated' : 'deactivated'} successfully`
    });
  } catch (err) {
    next(err);
  }
};

/** For somebody who has lost the phone. They sign in with the password and set up the new one. */
const resetMfa = async (req, res, next) => {
  try {
    const { userId } = req.body;
    const user = await User.findOne({ userId, isdeleted: false });
    if (!user) return res.status(constants.HTTP.NOT_FOUND).json({ success: false, message: constants.MESSAGES.NOT_FOUND });
    if (forbidden(req, res, user.role)) return;
    if (userId === req.user.userId) return res.status(constants.HTTP.BAD_REQUEST).json({ success: false, message: 'Change your own login codes under Settings' });
    await User.updateOne({ userId }, { $set: { mfaEnabledAt: null, updatedBy: req.user.userId }, $unset: { mfa: 1 } });
    logger.info(`[User] Login codes reset: ${user.email} by ${req.user.email}`);
    return res.json({ success: true, message: 'Login codes reset' });
  } catch (err) {
    next(err);
  }
};

export default {
  resetMfa,
  createUser,
  listUsers,
  viewUser,
  updateUser,
  toggleUser
};
