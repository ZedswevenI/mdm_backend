import logger from '../helpers/logger.js';
import constants from '../helpers/constants.js';

const errorHandler = (err, req, res, next) => {
  const statusCode = err.statusCode || err.status || constants.HTTP.INTERNAL_SERVER_ERROR;
  const message = err.message || constants.MESSAGES.INTERNAL_ERROR;
  logger.error(`[ErrorHandler] ${req.method} ${req.originalUrl} — ${statusCode}: ${message}`);
  if (err.stack) logger.error(err.stack);
  return res.status(statusCode).json({
    success: false,
    message,
    ...(process.env.NODE_ENV !== 'production' && { stack: err.stack })
  });
};

export default errorHandler;
