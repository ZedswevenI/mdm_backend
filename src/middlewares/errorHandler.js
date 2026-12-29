import logger from '../helpers/logger.js';
import constants from '../helpers/constants.js';

const errorHandler = (err, req, res, next) => {
  const badToken = ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(err.name);
  const statusCode = badToken ? constants.HTTP.UNAUTHORIZED : err.statusCode || err.status || (err.name === 'MulterError' && constants.HTTP.BAD_REQUEST) || constants.HTTP.INTERNAL_SERVER_ERROR;
  const message = err.message || constants.MESSAGES.INTERNAL_ERROR;
  logger.error(`[ErrorHandler] ${req.method} ${req.originalUrl} — ${statusCode}: ${message}`);
  if (err.stack) logger.error(err.stack);
  return res.status(statusCode).json({
    success: false,
    message: badToken ? constants.MESSAGES.UNAUTHORIZED : statusCode >= 500 ? constants.MESSAGES.INTERNAL_ERROR : message,
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
};

export default errorHandler;
