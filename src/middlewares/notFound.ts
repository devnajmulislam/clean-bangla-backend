import type { NextFunction, Request, Response } from 'express';
import AppError from '../errors/AppError.js';

/**
 * Forwards unmatched routes as 404 AppError to the global error handler.
 */
const notFound = (req: Request, _res: Response, next: NextFunction): void => {
  next(new AppError(404, `Route not found: ${req.method} ${req.originalUrl}`));
};

export default notFound;
