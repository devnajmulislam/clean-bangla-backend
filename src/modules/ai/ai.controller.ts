import type { NextFunction, Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import sendResponse from '../../utils/sendResponse.js';
import * as aiService from './ai.service.js';
import { aiChatSchema } from './ai.validation.js';

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export const aiRateLimit = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  const key = req.ip || 'unknown';
  const now = Date.now();

  if (rateBuckets.size > 1000) {
    for (const [bucketKey, entry] of rateBuckets.entries()) {
      if (now > entry.resetAt) {
        rateBuckets.delete(bucketKey);
      }
    }
  }

  const bucket = rateBuckets.get(key);

  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    next();
    return;
  }

  if (bucket.count >= MAX_REQUESTS_PER_WINDOW) {
    next(
      new AppError(
        429,
        'Too many AI chat requests. Please wait a minute before trying again.',
      ),
    );
    return;
  }

  bucket.count += 1;
  next();
};

export const chatWithAssistant = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = aiChatSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid chat message',
      );
    }

    const result = await aiService.generateWasteAssistantReply(parsed.data);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'AI response generated successfully',
      data: result,
    });
  },
);
