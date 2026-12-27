import type { NextFunction, Request, Response } from 'express';
import AppError from '../errors/AppError.js';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  message: string;
}

function getClientKey(req: Request): string {
  const forwarded =
    req.headers['x-vercel-forwarded-for'] ?? req.headers['x-forwarded-for'];
  const first =
    typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;
  return first || req.ip || 'unknown';
}

/**
 * Small in-memory fixed-window rate limiter.
 *
 * On serverless platforms each warm instance keeps its own counters, so this
 * is a best-effort abuse brake, not a global quota.
 */
export function createRateLimiter({ windowMs, max, message }: RateLimiterOptions) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, _res: Response, next: NextFunction): void => {
    const key = getClientKey(req);
    const now = Date.now();

    if (buckets.size > 1000) {
      for (const [bucketKey, entry] of buckets.entries()) {
        if (now > entry.resetAt) {
          buckets.delete(bucketKey);
        }
      }
    }

    const bucket = buckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (bucket.count >= max) {
      next(new AppError(429, message));
      return;
    }

    bucket.count += 1;
    next();
  };
}
