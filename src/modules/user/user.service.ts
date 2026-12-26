import mongoose from 'mongoose';
import AppError from '../../errors/AppError.js';
import type { UserRole } from '../../middlewares/auth.js';
import type { UpdateMyProfileInput } from './user.validation.js';

export interface SafeUserProfile {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
  role: UserRole;
  isActive: boolean;
  emailVerified: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const SAFE_USER_PROJECTION = {
  _id: 1,
  name: 1,
  email: 1,
  phone: 1,
  image: 1,
  role: 1,
  isActive: 1,
  emailVerified: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

function buildUserIdFilter(userId: string) {
  if (mongoose.Types.ObjectId.isValid(userId)) {
    return {
      $or: [
        { _id: new mongoose.Types.ObjectId(userId) },
        { _id: userId as unknown as mongoose.Types.ObjectId },
      ],
    };
  }
  return { _id: userId as unknown as mongoose.Types.ObjectId };
}

function formatSafeProfile(doc: Record<string, unknown>): SafeUserProfile {
  return {
    id: String(doc._id),
    name: typeof doc.name === 'string' ? doc.name : '',
    email: typeof doc.email === 'string' ? doc.email : '',
    phone: typeof doc.phone === 'string' ? doc.phone : null,
    image: typeof doc.image === 'string' ? doc.image : null,
    role: doc.role as UserRole,
    isActive: doc.isActive !== false,
    emailVerified: Boolean(doc.emailVerified),
    ...(doc.createdAt instanceof Date ? { createdAt: doc.createdAt } : {}),
    ...(doc.updatedAt instanceof Date ? { updatedAt: doc.updatedAt } : {}),
  };
}

export const getMyProfile = async (
  userId: string,
): Promise<SafeUserProfile> => {
  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(500, 'Database connection is not ready');
  }

  const userDoc = await db
    .collection('users')
    .findOne(buildUserIdFilter(userId), { projection: SAFE_USER_PROJECTION });

  if (!userDoc) {
    throw new AppError(404, 'User profile not found');
  }

  return formatSafeProfile(userDoc);
};

export const updateMyProfile = async (
  userId: string,
  payload: UpdateMyProfileInput,
): Promise<SafeUserProfile> => {
  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(500, 'Database connection is not ready');
  }

  // Strict field whitelist: only name and phone may be updated
  const updateFields: Record<string, unknown> = {
    updatedAt: new Date(),
  };

  if (payload.name !== undefined) {
    updateFields.name = payload.name;
  }
  if (payload.phone !== undefined) {
    updateFields.phone = payload.phone;
  }

  const updatedDoc = await db
    .collection('users')
    .findOneAndUpdate(
      buildUserIdFilter(userId),
      { $set: updateFields },
      {
        returnDocument: 'after',
        projection: SAFE_USER_PROJECTION,
      },
    );

  if (!updatedDoc) {
    throw new AppError(404, 'User profile not found');
  }

  return formatSafeProfile(updatedDoc);
};

export const updateMyAvatar = async (
  userId: string,
  imageUrl: string,
): Promise<SafeUserProfile> => {
  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(500, 'Database connection is not ready');
  }

  const updatedDoc = await db
    .collection('users')
    .findOneAndUpdate(
      buildUserIdFilter(userId),
      {
        $set: {
          image: imageUrl,
          updatedAt: new Date(),
        },
      },
      {
        returnDocument: 'after',
        projection: SAFE_USER_PROJECTION,
      },
    );

  if (!updatedDoc) {
    throw new AppError(404, 'User profile not found');
  }

  return formatSafeProfile(updatedDoc);
};
