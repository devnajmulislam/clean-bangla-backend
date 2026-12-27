import mongoose from 'mongoose';
import AppError from '../../errors/AppError.js';
import { CollectionRequest } from '../collectionRequest/collectionRequest.model.js';
import {
  generateTemporaryPassword,
  hashPassword,
} from '../../utils/password.js';
import type {
  CreateOperatorInput,
  ListOperatorsQuery,
  UpdateOperatorInput,
} from './operator.validation.js';

export interface SafeOperator {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
  role: 'OPERATOR';
  isActive: boolean;
  emailVerified: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface CreatedOperatorResult {
  operator: SafeOperator;
  temporaryPassword: string;
}

const SAFE_OPERATOR_PROJECTION = {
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

function parseObjectId(id: string): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'Invalid operator ID');
  }
  return new mongoose.Types.ObjectId(id);
}

function formatOperator(doc: Record<string, unknown>): SafeOperator {
  return {
    id: String(doc._id),
    name: typeof doc.name === 'string' ? doc.name : '',
    email: typeof doc.email === 'string' ? doc.email : '',
    phone: typeof doc.phone === 'string' ? doc.phone : null,
    image: typeof doc.image === 'string' ? doc.image : null,
    role: 'OPERATOR',
    isActive: doc.isActive !== false,
    emailVerified: Boolean(doc.emailVerified),
    ...(doc.createdAt instanceof Date ? { createdAt: doc.createdAt } : {}),
    ...(doc.updatedAt instanceof Date ? { updatedAt: doc.updatedAt } : {}),
  };
}

function getDb() {
  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(500, 'Database connection is not ready');
  }
  return db;
}

export const createOperator = async (
  payload: CreateOperatorInput,
): Promise<CreatedOperatorResult> => {
  const db = getDb();
  const usersCol = db.collection('users');
  const accountsCol = db.collection('accounts');

  const existingUser = await usersCol.findOne({ email: payload.email });
  if (existingUser) {
    throw new AppError(409, 'An account with this email already exists');
  }

  const temporaryPassword = generateTemporaryPassword(16);
  const hashedPassword = await hashPassword(temporaryPassword);
  const now = new Date();
  const userId = new mongoose.Types.ObjectId();

  const newUserDoc = {
    _id: userId,
    name: payload.name,
    email: payload.email,
    emailVerified: true,
    phone: payload.phone ?? null,
    image: null,
    role: 'OPERATOR' as const,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  await usersCol.insertOne(newUserDoc);

  try {
    await accountsCol.insertOne({
      _id: new mongoose.Types.ObjectId(),
      accountId: String(userId),
      providerId: 'credential',
      userId,
      password: hashedPassword,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    await usersCol.deleteOne({ _id: userId });
    throw error;
  }

  return {
    operator: formatOperator(newUserDoc),
    temporaryPassword,
  };
};

export interface OperatorScopeOptions {
  isDemoOnly?: boolean;
}

export const listOperators = async (
  query: Partial<ListOperatorsQuery> = {},
  options: OperatorScopeOptions = {},
) => {
  const db = getDb();
  const page = query.page ?? 1;
  const limit = query.limit ?? 20;
  const sortDir = query.sortOrder === 'asc' ? 1 : -1;

  const filter: Record<string, unknown> = {
    role: 'OPERATOR',
    ...(options.isDemoOnly ? { isDemo: true } : {}),
  };
  if (typeof query.isActive === 'boolean') {
    filter.isActive = query.isActive;
  }
  if (query.search) {
    const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$or = [{ name: regex }, { email: regex }, { phone: regex }];
  }

  const usersCol = db.collection('users');
  const [docs, total] = await Promise.all([
    usersCol
      .find(filter, { projection: SAFE_OPERATOR_PROJECTION })
      .sort({ createdAt: sortDir })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    usersCol.countDocuments(filter),
  ]);

  return {
    data: docs.map((doc) => formatOperator(doc)),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
};

export const getOperatorById = async (
  id: string,
  options: OperatorScopeOptions = {},
): Promise<SafeOperator> => {
  const db = getDb();
  const objectId = parseObjectId(id);

  const doc = await db
    .collection('users')
    .findOne(
      { _id: objectId, role: 'OPERATOR' },
      { projection: { ...SAFE_OPERATOR_PROJECTION, isDemo: 1 } },
    );

  if (!doc) {
    throw new AppError(404, 'Operator not found');
  }

  if (options.isDemoOnly && doc.isDemo !== true) {
    throw new AppError(
      403,
      'Demo accounts can only view dedicated demo operators',
    );
  }

  return formatOperator(doc);
};

export interface OperatorDetailsResult {
  operator: SafeOperator;
  stats: {
    totalAssigned: number;
    completed: number;
    pending: number;
    collectedWeight: number;
  };
  assignedRequests: Array<{
    id: string;
    requestNumber: string;
    requestStatus: string;
    paymentStatus: string;
    preferredPickupDate: Date;
    estimatedTotalWeight: number;
    actualTotalWeight: number | null;
    estimatedTotalFee: number;
    finalTotalFee: number | null;
    serviceAreaName: string;
    createdAt: Date;
  }>;
}

export const getOperatorDetails = async (
  id: string,
  options: OperatorScopeOptions = {},
): Promise<OperatorDetailsResult> => {
  const operator = await getOperatorById(id, options);
  const operatorObjectId = parseObjectId(id);
  const demoMatch = options.isDemoOnly ? { isDemo: true } : {};

  const [statusAgg, weightAgg, assignedDocs] = await Promise.all([
    CollectionRequest.aggregate<{ _id: string; count: number }>([
      { $match: { assignedOperatorId: operatorObjectId, ...demoMatch } },
      { $group: { _id: '$requestStatus', count: { $sum: 1 } } },
    ]),
    CollectionRequest.aggregate<{ _id: null; collectedWeight: number }>([
      { $match: { assignedOperatorId: operatorObjectId, ...demoMatch } },
      {
        $group: {
          _id: null,
          collectedWeight: { $sum: { $ifNull: ['$actualTotalWeight', 0] } },
        },
      },
    ]),
    CollectionRequest.find({
      assignedOperatorId: operatorObjectId,
      ...demoMatch,
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
  ]);

  const counts = new Map(statusAgg.map((s) => [s._id, s.count]));
  const totalAssigned = statusAgg.reduce((sum, s) => sum + s.count, 0);
  const completed = counts.get('COMPLETED') ?? 0;
  const pending =
    (counts.get('APPROVED') ?? 0) +
    (counts.get('SCHEDULED') ?? 0) +
    (counts.get('COLLECTED') ?? 0) +
    (counts.get('AWAITING_PAYMENT') ?? 0) +
    (counts.get('PAID') ?? 0);

  return {
    operator,
    stats: {
      totalAssigned,
      completed,
      pending,
      collectedWeight:
        Math.round((weightAgg[0]?.collectedWeight ?? 0) * 100) / 100,
    },
    assignedRequests: assignedDocs.map((req) => ({
      id: String(req._id),
      requestNumber: req.requestNumber,
      requestStatus: req.requestStatus,
      paymentStatus: req.paymentStatus,
      preferredPickupDate: req.preferredPickupDate,
      estimatedTotalWeight: req.estimatedTotalWeight,
      actualTotalWeight: req.actualTotalWeight ?? null,
      estimatedTotalFee: req.estimatedTotalFee,
      finalTotalFee: req.finalTotalFee ?? null,
      serviceAreaName: req.pickupAddress?.serviceAreaName ?? '',
      createdAt: req.createdAt,
    })),
  };
};

export const updateOperator = async (
  id: string,
  payload: UpdateOperatorInput,
): Promise<SafeOperator> => {
  const db = getDb();
  const objectId = parseObjectId(id);

  const updateFields: Record<string, unknown> = {
    updatedAt: new Date(),
  };
  if (payload.name !== undefined) {
    updateFields.name = payload.name;
  }
  if (payload.phone !== undefined) {
    updateFields.phone = payload.phone;
  }

  const updated = await db
    .collection('users')
    .findOneAndUpdate(
      { _id: objectId, role: 'OPERATOR' },
      { $set: updateFields },
      {
        returnDocument: 'after',
        projection: SAFE_OPERATOR_PROJECTION,
      },
    );

  if (!updated) {
    throw new AppError(404, 'Operator not found');
  }

  return formatOperator(updated);
};

export const updateOperatorStatus = async (
  id: string,
  isActive: boolean,
): Promise<SafeOperator> => {
  const db = getDb();
  const objectId = parseObjectId(id);

  const updated = await db
    .collection('users')
    .findOneAndUpdate(
      { _id: objectId, role: 'OPERATOR' },
      { $set: { isActive, updatedAt: new Date() } },
      {
        returnDocument: 'after',
        projection: SAFE_OPERATOR_PROJECTION,
      },
    );

  if (!updated) {
    throw new AppError(404, 'Operator not found');
  }

  return formatOperator(updated);
};

export const deleteOperator = async (id: string): Promise<void> => {
  const db = getDb();
  const objectId = parseObjectId(id);

  const existing = await db
    .collection('users')
    .findOne({ _id: objectId, role: 'OPERATOR' }, { projection: { _id: 1 } });

  if (!existing) {
    throw new AppError(404, 'Operator not found');
  }

  // Prevent deletion if the operator is linked to any collection request records
  const requestFilter = {
    $or: [
      { operatorId: objectId },
      { operatorId: String(objectId) },
      { assignedOperatorId: objectId },
      { assignedOperatorId: String(objectId) },
    ],
  };

  const collections = await db
    .listCollections({ name: /^collectionrequests$/i })
    .toArray();

  for (const col of collections) {
    const linkedRequest = await db.collection(col.name).findOne(requestFilter, {
      projection: { _id: 1 },
    });
    if (linkedRequest) {
      throw new AppError(
        409,
        'Cannot delete operator with existing collection request records',
      );
    }
  }

  await db.collection('sessions').deleteMany({ userId: objectId });
  await db.collection('accounts').deleteMany({ userId: objectId });
  await db.collection('users').deleteOne({ _id: objectId, role: 'OPERATOR' });
};
