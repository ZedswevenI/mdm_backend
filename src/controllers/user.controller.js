import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import constants from '../helpers/constants.js';
import logger from '../helpers/logger.js';

const createUser = async (req, res, next) => {
  try {
    const { full_name, email, phone, password, role } = req.body;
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
    user.isActive = isActive;
    user.updatedBy = req.user.userId;
    await user.save();
    logger.info(`[User] Toggled: ${user.email} → isActive=${isActive}`);
    return res.status(constants.HTTP.OK).json({
      success: true,
      message: `User ${isActive ? 'activated' : 'deactivated'} successfully`
    });
  } catch (err) {
    next(err);
  }
};

export default {
  createUser,
  listUsers,
  viewUser,
  updateUser,
  toggleUser
};
