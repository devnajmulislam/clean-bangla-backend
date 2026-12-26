import type { Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import { uploadImageBuffer } from '../../utils/cloudinary.js';
import sendResponse from '../../utils/sendResponse.js';
import * as userService from './user.service.js';
import { updateMyProfileSchema } from './user.validation.js';

export const getMyProfile = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const profile = await userService.getMyProfile(req.user.id);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Profile retrieved successfully',
      data: profile,
    });
  },
);

export const updateMyProfile = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = updateMyProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid profile data';
      throw new AppError(400, firstIssue);
    }

    const updated = await userService.updateMyProfile(req.user.id, parsed.data);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Profile updated successfully',
      data: updated,
    });
  },
);

export const uploadMyAvatar = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }
    if (!req.file) {
      throw new AppError(400, 'Image file is required');
    }

    const uploaded = await uploadImageBuffer(
      req.file.buffer,
      'clean-bangla/avatars',
    );
    const updated = await userService.updateMyAvatar(
      req.user.id,
      uploaded.url,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Profile image updated successfully',
      data: updated,
    });
  },
);
