import type { Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import sendResponse from '../../utils/sendResponse.js';
import * as notificationService from './notification.service.js';
import { listNotificationsQuerySchema } from './notification.validation.js';

export const listMyNotifications = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = listNotificationsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await notificationService.listUserNotifications(
      req.user.id,
      parsed.data,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Notifications retrieved successfully',
      meta: result.meta,
      data: result.data,
    });
  },
);

export const getUnreadCount = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const result = await notificationService.getUnreadCount(req.user.id);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Unread notification count retrieved successfully',
      data: result,
    });
  },
);

export const markAsRead = catchAsync(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required');
  }

  const id = req.params.id;
  if (typeof id !== 'string' || !id) {
    throw new AppError(400, 'Notification ID is required');
  }

  const updated = await notificationService.markAsRead(req.user.id, id);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Notification marked as read',
    data: updated,
  });
});

export const markAllAsRead = catchAsync(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required');
  }

  const result = await notificationService.markAllAsRead(req.user.id);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'All notifications marked as read',
    data: result,
  });
});
