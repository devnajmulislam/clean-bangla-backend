import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import AppError from '../errors/AppError.js';

const MAX_IMAGE_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB (Vercel Serverless body limit safe)
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_SIZE_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
      cb(
        new AppError(
          400,
          'Invalid file type. Only JPEG, PNG, WebP, and AVIF images are allowed.',
        ),
      );
      return;
    }
    cb(null, true);
  },
});

export const uploadSingleImage = (fieldName = 'image') => {
  const middleware = upload.single(fieldName);
  return (req: Request, res: Response, next: NextFunction): void => {
    middleware(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }

      if (err instanceof AppError) {
        next(err);
        return;
      }

      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(new AppError(400, 'Image file size must not exceed 4 MB'));
          return;
        }
        next(new AppError(400, err.message));
        return;
      }

      next(new AppError(400, 'Invalid image upload request'));
    });
  };
};
