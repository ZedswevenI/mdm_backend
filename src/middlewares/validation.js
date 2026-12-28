import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import constants from '../helpers/constants.js';

const ajv = new Ajv({ allErrors: true, coerceTypes: false });
addFormats(ajv);

const validate = (schema) => {
  const validateFn = ajv.compile(schema);
  return (req, res, next) => {
    const valid = validateFn(req.body);
    if (!valid) {
      const errors = validateFn.errors.map((e) => ({
        field: e.instancePath.replace('/', '') || e.params?.missingProperty || 'unknown',
        message: e.message
      }));
      return res.status(constants.HTTP.UNPROCESSABLE_ENTITY).json({
        success: false,
        message: constants.MESSAGES.VALIDATION_ERROR,
        errors
      });
    }
    next();
  };
};

export default validate;
