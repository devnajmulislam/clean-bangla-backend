import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import AppError from '../errors/AppError.js';

export const USER_ROLES = ['CUSTOMER', 'OPERATOR', 'ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface AuthenticatedUser {
  id: string;
  email: string;
  name?: string;
  role: UserRole;
  isActive: boolean;
  isDemo: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

const JWKS = createRemoteJWKSet(new URL(env.AUTH_JWKS_URL));

function isValidRole(value: unknown): value is UserRole {
  return (
    typeof value === 'string' &&
    (USER_ROLES as readonly string[]).includes(value)
  );
}

/**
 * Verifies the Bearer JWT issued by Better Auth against its JWKS endpoint,
 * then loads the canonical user record from MongoDB `users` so role and
 * active status always reflect current database state.
 */
export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next(new AppError(401, 'Authentication token is missing'));
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      next(new AppError(401, 'Authentication token is missing'));
      return;
    }

    const { payload } = await jwtVerify(token, JWKS, {
      issuer: env.AUTH_ISSUER,
      audience: env.AUTH_AUDIENCE,
    });

    const userId =
      typeof payload.sub === 'string' && payload.sub
        ? payload.sub
        : typeof payload.id === 'string' && payload.id
          ? payload.id
          : null;

    if (!userId) {
      next(new AppError(401, 'Invalid token subject'));
      return;
    }

    const db = mongoose.connection.db;
    if (!db) {
      next(new AppError(500, 'Database connection is not ready'));
      return;
    }

    const idFilter = mongoose.Types.ObjectId.isValid(userId)
      ? {
          $or: [
            { _id: new mongoose.Types.ObjectId(userId) },
            { _id: userId as unknown as mongoose.Types.ObjectId },
          ],
        }
      : { _id: userId as unknown as mongoose.Types.ObjectId };

    const userDoc = await db.collection('users').findOne(idFilter, {
      projection: {
        _id: 1,
        email: 1,
        name: 1,
        role: 1,
        isActive: 1,
        isDemo: 1,
      },
    });

    if (!userDoc) {
      next(new AppError(401, 'User account not found'));
      return;
    }

    if (userDoc.isActive === false) {
      next(new AppError(403, 'User account is inactive'));
      return;
    }

    if (!isValidRole(userDoc.role)) {
      next(new AppError(403, 'User role is invalid'));
      return;
    }

    if (typeof userDoc.email !== 'string') {
      next(new AppError(401, 'User account is invalid'));
      return;
    }

    req.user = {
      id: String(userDoc._id),
      email: userDoc.email,
      ...(typeof userDoc.name === 'string' ? { name: userDoc.name } : {}),
      role: userDoc.role,
      isActive: userDoc.isActive !== false,
      isDemo: userDoc.isDemo === true,
    };

    next();
  } catch (error) {
    if (env.NODE_ENV === 'development') {
      console.error('JWT verification error:', error);
    }
    if (error instanceof errors.JWTExpired) {
      next(new AppError(401, 'Authentication token has expired'));
      return;
    }
    next(new AppError(401, 'Invalid or unverifiable authentication token'));
  }
};

/**
 * Restricts route access to users having one of the allowed roles.
 * Must be used after `authenticate`.
 */
export const authorize = (...allowedRoles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError(403, 'Forbidden: insufficient permissions'));
      return;
    }

    next();
  };
};

/**
 * Prevents public demo accounts from modifying shared platform catalogs
 * (waste categories, service areas) or real user/operator accounts.
 */
export const rejectDemoMutations = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (req.user?.isDemo) {
    next(
      new AppError(
        403,
        'Demo accounts have restricted permissions and cannot modify or delete platform configuration or user accounts',
      ),
    );
    return;
  }

  next();
};
