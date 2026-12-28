import constants from '../helpers/constants.js';

const authorise = (...allowedRoles) => {
  return (req, res, next) => {
    const role = req.user?.role;
    if (!role) {
      return res.status(constants.HTTP.UNAUTHORIZED).json({
        success: false,
        message: constants.MESSAGES.UNAUTHORIZED
      });
    }
    if (!allowedRoles.includes(role)) {
      return res.status(constants.HTTP.FORBIDDEN).json({
        success: false,
        message: constants.MESSAGES.FORBIDDEN
      });
    }
    next();
  };
};

export default authorise;
