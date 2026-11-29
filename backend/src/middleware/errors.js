const { ZodError } = require('zod');
const { ValidationError, UniqueConstraintError } = require('sequelize');

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation failed',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  if (err instanceof UniqueConstraintError) {
    return res.status(409).json({ error: 'Duplicate value', details: err.errors.map((e) => e.path) });
  }
  if (err instanceof ValidationError) {
    return res.status(400).json({ error: 'Validation failed', details: err.errors.map((e) => e.message) });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }

  if (process.env.NODE_ENV !== 'test') console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = { HttpError, errorHandler };
