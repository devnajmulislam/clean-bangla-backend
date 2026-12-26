import type { ErrorRequestHandler } from 'express';
import mongoose from 'mongoose';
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
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = `Invalid ${err.path || 'identifier'} format`;
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    const firstIssue = Object.values(err.errors)[0];
    message = firstIssue?.message || 'Validation failed';
  } else if (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  ) {
    statusCode = 409;
    message = 'Duplicate record conflict';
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