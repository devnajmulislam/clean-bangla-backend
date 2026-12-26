import mongoose from 'mongoose';
import AppError from '../../errors/AppError.js';
import {
  Notification,
  type INotification,
  type NotificationType,
} from './notification.model.js';
import type { ListNotificationsQuery } from './notification.validation.js';

export interface NotificationDTO {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: NotificationType;
  relatedRequestId: string | null;
  isRead: boolean;
  createdAt: Date;
}

export interface CreateNotificationInput {
  userId: mongoose.Types.ObjectId;
  title: string;
  message: string;
  type: NotificationType;
  relatedRequestId?: mongoose.Types.ObjectId;
}

function toDTO(doc: INotification): NotificationDTO {
  return {
    id: String(doc._id),
    userId: String(doc.userId),
    title: doc.title,
    message: doc.message,
    type: doc.type,
    relatedRequestId: doc.relatedRequestId
      ? String(doc.relatedRequestId)
      : null,
    isRead: doc.isRead,
    createdAt: doc.createdAt,
  };
}

function parseObjectId(id: string, label = 'ID'): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(id);
}

/**
 * Persists a notification safely without breaking the caller's main workflow
 * if notification creation fails.
 */
export async function createNotificationSafe(
  input: CreateNotificationInput,
): Promise<void> {
  try {
    await Notification.create({
      userId: input.userId,
      title: input.title,
      message: input.message,
      type: input.type,
      relatedRequestId: input.relatedRequestId ?? null,
    });
  } catch (error) {
    console.error('Failed to create notification:', error);
  }
}

export async function listUserNotifications(
  userId: string,
  query: ListNotificationsQuery,
) {
  const userObjectId = parseObjectId(userId, 'user ID');
  const filter: Record<string, unknown> = { userId: userObjectId };

  if (query.isRead !== undefined) {
    filter.isRead = query.isRead === 'true';
  }

  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit),
    Notification.countDocuments(filter),
  ]);

  return {
    data: docs.map(toDTO),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function getUnreadCount(
  userId: string,
): Promise<{ unreadCount: number }> {
  const userObjectId = parseObjectId(userId, 'user ID');
  const unreadCount = await Notification.countDocuments({
    userId: userObjectId,
    isRead: false,
  });
  return { unreadCount };
}

export async function markAsRead(
  userId: string,
  notificationId: string,
): Promise<NotificationDTO> {
  const userObjectId = parseObjectId(userId, 'user ID');
  const notifObjectId = parseObjectId(notificationId, 'notification ID');

  const existing = await Notification.findById(notifObjectId);
  if (!existing) {
    throw new AppError(404, 'Notification not found');
  }

  if (String(existing.userId) !== String(userObjectId)) {
    throw new AppError(
      403,
      'Forbidden: you can only update your own notifications',
    );
  }

  if (!existing.isRead) {
    existing.isRead = true;
    await existing.save();
  }

  return toDTO(existing);
}

export async function markAllAsRead(
  userId: string,
): Promise<{ modifiedCount: number }> {
  const userObjectId = parseObjectId(userId, 'user ID');
  const result = await Notification.updateMany(
    { userId: userObjectId, isRead: false },
    { $set: { isRead: true } },
  );
  return { modifiedCount: result.modifiedCount };
}
