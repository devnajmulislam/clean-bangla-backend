import type { ErrorRequestHandler } from 'express';
import AppError from '../errors/AppError.js';
import { env } from '../config/env.js';

/**
 * Global Express error-handling middleware.
 */
const globalErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  let statusCode = 500;
  let message = 'Internal Server Error';

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
  } else if (err instanceof SyntaxError && 'status' in err && err.status === 400) {
    statusCode = 400;
    message = 'Invalid JSON payload';
  } else if (err instanceof Error && env.NODE_ENV === 'development') {
    message = err.message;
  }

  if (statusCode === 500) {
    console.error(err);
  }

  res.status(statusCode).json({
    success: false,
    message,
    ...(env.NODE_ENV === 'development' && err instanceof Error
      ? { stack: err.stack }
      : {}),
  });
};

export default globalErrorHandler;