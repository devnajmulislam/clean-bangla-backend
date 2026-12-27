import { createHash } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import AppError from '../../errors/AppError.js';
import { deleteCloudinaryImage } from '../../utils/cloudinary.js';
import { createNotificationSafe } from '../notification/notification.service.js';
import {
  recordStatusHistory,
  RequestStatusHistory,
} from '../requestStatusHistory/requestStatusHistory.model.js';
import {
  getHistoryByRequestId,
  type RequestStatusHistoryDTO,
} from '../requestStatusHistory/requestStatusHistory.service.js';
import { ServiceArea } from '../serviceArea/serviceArea.model.js';
import { WasteCategory } from '../wasteCategory/wasteCategory.model.js';
import {
  CollectionRequest,
  type ICollectionRequest,
  type IWasteItemSnapshot,
} from './collectionRequest.model.js';
import type {
  CreateCollectionRequestInput,
  ListMyRequestsQuery,
} from './collectionRequest.validation.js';

const CANCELLABLE_STATUS_LIST: ICollectionRequest['requestStatus'][] = [
  'REQUESTED',
  'APPROVED',
  'SCHEDULED',
];

const CANCELLABLE_STATUSES = new Set<string>(CANCELLABLE_STATUS_LIST);

export interface CollectionRequestDTO {
  id: string;
  requestNumber: string;
  customerId: string;
  assignedOperatorId: string | null;
  wasteItems: Array<{
    categoryId: string;
    categoryName: string;
    categoryImage: string;
    estimatedWeight: number;
    pricePerKg: number;
    estimatedFee: number;
    actualWeight: number | null;
    finalFee: number | null;
    recyclableWeight: number | null;
    nonRecyclableWeight: number | null;
    processingStatus: string;
    processingNotes: string | null;
    recyclingCenter: string | null;
    processedAt: Date | null;
  }>;
  pickupAddress: {
    addressDetails: string;
    city: string;
    district: string;
    serviceAreaId: string;
    serviceAreaName: string;
  };
  preferredPickupDate: Date;
  preferredPickupTime: string;
  specialInstructions: string | null;
  description: string | null;
  wasteImage: string | null;
  estimatedTotalWeight: number;
  estimatedTotalFee: number;
  actualTotalWeight: number | null;
  finalTotalFee: number | null;
  collectionProofImage: string | null;
  collectionNotes: string | null;
  collectionDate: Date | null;
  rejectionReason: string | null;
  requestStatus: string;
  paymentStatus: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SafeOperatorSummary {
  id: string;
  name: string;
  phone: string | null;
}

export interface CollectionRequestDetailsDTO extends CollectionRequestDTO {
  assignedOperator: SafeOperatorSummary | null;
  statusHistory: RequestStatusHistoryDTO[];
}

function normalizeOptionalString(
  value: string | null | undefined,
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export interface RawOperatorRecord {
  _id: unknown;
  name?: unknown;
  phone?: unknown;
}

function toSafeOperatorSummary(
  doc: RawOperatorRecord | null | undefined,
): SafeOperatorSummary | null {
  if (!doc || !doc._id) {
    return null;
  }
  const name = typeof doc.name === 'string' ? doc.name.trim() : '';
  const phone =
    typeof doc.phone === 'string' && doc.phone.trim() ? doc.phone.trim() : null;

  if (!name && !phone) {
    return null;
  }

  return {
    id: String(doc._id),
    name: name || 'Assigned Operator',
    phone,
  };
}

async function fetchOperatorRecordById(
  operatorId: mongoose.Types.ObjectId,
): Promise<RawOperatorRecord | null> {
  const db = mongoose.connection.db;
  if (!db) {
    return null;
  }

  const doc = await db
    .collection('users')
    .findOne(
      { _id: operatorId },
      { projection: { _id: 1, name: 1, phone: 1 } },
    );

  return doc as RawOperatorRecord | null;
}

function toDTO(doc: ICollectionRequest): CollectionRequestDTO {
  return {
    id: String(doc._id),
    requestNumber: doc.requestNumber,
    customerId: String(doc.customerId),
    assignedOperatorId: doc.assignedOperatorId
      ? String(doc.assignedOperatorId)
      : null,
    wasteItems: doc.wasteItems.map((item) => ({
      categoryId: String(item.categoryId),
      categoryName: item.categoryName,
      categoryImage: item.categoryImage,
      estimatedWeight: item.estimatedWeight,
      pricePerKg: item.pricePerKg,
      estimatedFee: item.estimatedFee,
      actualWeight: item.actualWeight ?? null,
      finalFee: item.finalFee ?? null,
      recyclableWeight: item.recyclableWeight ?? null,
      nonRecyclableWeight: item.nonRecyclableWeight ?? null,
      processingStatus: item.processingStatus,
      processingNotes: normalizeOptionalString(item.processingNotes),
      recyclingCenter: normalizeOptionalString(item.recyclingCenter),
      processedAt: item.processedAt ?? null,
    })),
    pickupAddress: {
      addressDetails: doc.pickupAddress.addressDetails,
      city: doc.pickupAddress.city,
      district: doc.pickupAddress.district,
      serviceAreaId: String(doc.pickupAddress.serviceAreaId),
      serviceAreaName: doc.pickupAddress.serviceAreaName,
    },
    preferredPickupDate: doc.preferredPickupDate,
    preferredPickupTime: doc.preferredPickupTime,
    specialInstructions: normalizeOptionalString(doc.specialInstructions),
    description: normalizeOptionalString(doc.description),
    wasteImage: normalizeOptionalString(doc.wasteImage),
    estimatedTotalWeight: doc.estimatedTotalWeight,
    estimatedTotalFee: doc.estimatedTotalFee,
    actualTotalWeight: doc.actualTotalWeight ?? null,
    finalTotalFee: doc.finalTotalFee ?? null,
    collectionProofImage: normalizeOptionalString(doc.collectionProofImage),
    collectionNotes: normalizeOptionalString(doc.collectionNotes),
    collectionDate: doc.collectionDate ?? null,
    rejectionReason: normalizeOptionalString(doc.rejectionReason),
    requestStatus: doc.requestStatus,
    paymentStatus: doc.paymentStatus,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function parseObjectId(id: string, label = 'ID'): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(id);
}

async function generateRequestNumber(): Promise<string> {
  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(500, 'Database connection is not ready');
  }

  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const period = `${year}${month}`;
  const counterKey = `collectionRequest:${period}`;

  const result = await db
    .collection<{ _id: string; seq: number }>('counters')
    .findOneAndUpdate(
      { _id: counterKey },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    );

  const seq = result?.seq ?? 1;
  return `WST-${period}-${String(seq).padStart(4, '0')}`;
}

function isTransactionUnsupportedError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.message.includes('Transaction numbers are only allowed') ||
    err.message.includes('replica set')
  );
}

const DUPLICATE_FINGERPRINT_WINDOW_MS = 15_000;
const IDEMPOTENCY_IN_PROGRESS_LEASE_MS = 60_000;
const IDEMPOTENCY_COMPLETED_TTL_MS = 24 * 60 * 60 * 1000;

interface IdempotencyLockDoc {
  _id: string;
  customerId: mongoose.Types.ObjectId;
  kind: 'IDEMPOTENCY_KEY' | 'FINGERPRINT';
  status: 'IN_PROGRESS' | 'COMPLETED';
  requestId: mongoose.Types.ObjectId | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type AcquireSubmissionLockResult =
  | { status: 'ACQUIRED'; lockId: string }
  | { status: 'IN_PROGRESS' }
  | { status: 'COMPLETED'; requestId: mongoose.Types.ObjectId | null };

export interface CreateCollectionRequestOptions {
  idempotencyKey?: string;
  isDemo?: boolean;
}

export interface CreateCollectionRequestDeps {
  findActiveServiceArea: (serviceAreaId: mongoose.Types.ObjectId) => Promise<{
    _id: mongoose.Types.ObjectId;
    name: string;
  } | null>;
  findActiveWasteCategories: (
    categoryIds: mongoose.Types.ObjectId[],
  ) => Promise<
    Array<{
      _id: mongoose.Types.ObjectId;
      name: string;
      image: string;
      pricePerKg: number;
    }>
  >;
  generateRequestNumber: () => Promise<string>;
  findRequestById: (
    requestObjectId: mongoose.Types.ObjectId,
  ) => Promise<ICollectionRequest | null>;
  acquireLock: (params: {
    lockId: string;
    customerObjectId: mongoose.Types.ObjectId;
    kind: 'IDEMPOTENCY_KEY' | 'FINGERPRINT';
  }) => Promise<AcquireSubmissionLockResult>;
  completeLock: (params: {
    lockId: string;
    kind: 'IDEMPOTENCY_KEY' | 'FINGERPRINT';
    requestId: mongoose.Types.ObjectId;
  }) => Promise<void>;
  releaseLock: (lockId: string) => Promise<void>;
  createRequestAndHistory: (params: {
    requestPayload: Record<string, unknown>;
    customerObjectId: mongoose.Types.ObjectId;
    location: string;
  }) => Promise<ICollectionRequest>;
  deleteImage: (publicId: string) => Promise<void>;
}

export function buildSubmissionFingerprint(
  customerObjectId: mongoose.Types.ObjectId,
  payload: CreateCollectionRequestInput,
): string {
  const canonical = {
    customerId: String(customerObjectId),
    wasteItems: [...payload.wasteItems]
      .sort((a, b) => a.categoryId.localeCompare(b.categoryId))
      .map((item) => ({
        categoryId: item.categoryId,
        estimatedWeight: Number(item.estimatedWeight.toFixed(2)),
      })),
    pickupAddress: {
      addressDetails: payload.pickupAddress.addressDetails.trim(),
      city: payload.pickupAddress.city.trim(),
      district: payload.pickupAddress.district.trim(),
      serviceAreaId: payload.pickupAddress.serviceAreaId,
    },
    preferredPickupDate: payload.preferredPickupDate,
    preferredPickupTime: payload.preferredPickupTime.trim(),
    specialInstructions: payload.specialInstructions?.trim() ?? null,
    description: payload.description?.trim() ?? null,
    wasteImage: payload.wasteImage?.trim() ?? null,
  };

  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === 11000
  );
}

const defaultCreateCollectionRequestDeps: CreateCollectionRequestDeps = {
  findActiveServiceArea: (serviceAreaId) =>
    ServiceArea.findOne({ _id: serviceAreaId, isActive: true }),
  findActiveWasteCategories: (categoryIds) =>
    WasteCategory.find({ _id: { $in: categoryIds }, isActive: true }),
  generateRequestNumber,
  findRequestById: (requestObjectId) =>
    CollectionRequest.findById(requestObjectId).exec(),
  acquireLock: async ({ lockId, customerObjectId, kind }) => {
    const db = mongoose.connection.db;
    if (!db) {
      throw new AppError(500, 'Database connection is not ready');
    }

    const col = db.collection<IdempotencyLockDoc>('requestidempotencykeys');
    const now = new Date();
    const leaseMs =
      kind === 'IDEMPOTENCY_KEY'
        ? IDEMPOTENCY_IN_PROGRESS_LEASE_MS
        : DUPLICATE_FINGERPRINT_WINDOW_MS;
    const leaseEnd = new Date(now.getTime() + leaseMs);

    try {
      await col.insertOne({
        _id: lockId,
        customerId: customerObjectId,
        kind,
        status: 'IN_PROGRESS',
        requestId: null,
        expiresAt: leaseEnd,
        createdAt: now,
        updatedAt: now,
      });
      return { status: 'ACQUIRED', lockId };
    } catch (err) {
      if (!isDuplicateKeyError(err)) {
        throw err;
      }

      const reclaimFilter =
        kind === 'IDEMPOTENCY_KEY'
          ? {
              _id: lockId,
              status: 'IN_PROGRESS' as const,
              expiresAt: { $lte: now },
            }
          : {
              _id: lockId,
              expiresAt: { $lte: now },
            };

      const reclaimed = await col.findOneAndUpdate(
        reclaimFilter,
        {
          $set: {
            customerId: customerObjectId,
            kind,
            status: 'IN_PROGRESS',
            requestId: null,
            expiresAt: leaseEnd,
            updatedAt: now,
          },
        },
        { returnDocument: 'after' },
      );

      if (reclaimed) {
        return { status: 'ACQUIRED', lockId };
      }

      const existing = await col.findOne({ _id: lockId });
      if (existing?.status === 'COMPLETED') {
        return {
          status: 'COMPLETED',
          requestId: existing.requestId ?? null,
        };
      }
      return { status: 'IN_PROGRESS' };
    }
  },
  completeLock: async ({ lockId, kind, requestId }) => {
    const db = mongoose.connection.db;
    if (!db) return;

    const now = new Date();
    const ttlMs =
      kind === 'IDEMPOTENCY_KEY'
        ? IDEMPOTENCY_COMPLETED_TTL_MS
        : DUPLICATE_FINGERPRINT_WINDOW_MS;

    await db.collection<IdempotencyLockDoc>('requestidempotencykeys').updateOne(
      { _id: lockId, status: 'IN_PROGRESS' },
      {
        $set: {
          status: 'COMPLETED',
          requestId,
          expiresAt: new Date(now.getTime() + ttlMs),
          updatedAt: now,
        },
      },
    );
  },
  releaseLock: async (lockId) => {
    const db = mongoose.connection.db;
    if (!db) return;
    await db
      .collection<IdempotencyLockDoc>('requestidempotencykeys')
      .deleteOne({ _id: lockId, status: 'IN_PROGRESS' });
  },
  createRequestAndHistory: async ({
    requestPayload,
    customerObjectId,
    location,
  }) => {
    const persistWithSession = async (session?: ClientSession) => {
      const [created] = await CollectionRequest.create([requestPayload], {
        session,
      });
      await recordStatusHistory(
        {
          requestId: created._id as mongoose.Types.ObjectId,
          status: 'REQUESTED',
          changedBy: customerObjectId,
          changedByRole: 'CUSTOMER',
          location,
          note: 'Pickup request submitted by customer',
        },
        session,
      );
      return created;
    };

    const session = await mongoose.startSession();
    try {
      let createdDoc: ICollectionRequest | undefined;
      await session.withTransaction(async () => {
        createdDoc = await persistWithSession(session);
      });
      if (!createdDoc) {
        throw new AppError(500, 'Failed to create collection request');
      }
      return createdDoc;
    } catch (txError) {
      if (!isTransactionUnsupportedError(txError)) {
        throw txError;
      }
      // Fallback for standalone MongoDB instances without replica-set transactions
      const created = await CollectionRequest.create(requestPayload);
      try {
        await recordStatusHistory({
          requestId: created._id as mongoose.Types.ObjectId,
          status: 'REQUESTED',
          changedBy: customerObjectId,
          changedByRole: 'CUSTOMER',
          location,
          note: 'Pickup request submitted by customer',
        });
      } catch (histError) {
        await CollectionRequest.deleteOne({ _id: created._id });
        throw histError;
      }
      return created;
    } finally {
      await session.endSession();
    }
  },
  deleteImage: deleteCloudinaryImage,
};

export const createCollectionRequestWithDeps = async (
  customerId: string,
  payload: CreateCollectionRequestInput,
  options: CreateCollectionRequestOptions = {},
  deps: Partial<CreateCollectionRequestDeps> = {},
): Promise<CollectionRequestDTO> => {
  const resolved: CreateCollectionRequestDeps = {
    ...defaultCreateCollectionRequestDeps,
    ...deps,
  };
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const serviceAreaObjectId = parseObjectId(
    payload.pickupAddress.serviceAreaId,
    'service area ID',
  );

  const normalizedIdempotencyKey =
    typeof options.idempotencyKey === 'string' && options.idempotencyKey.trim()
      ? options.idempotencyKey.trim()
      : undefined;
  const submissionFingerprint = buildSubmissionFingerprint(
    customerObjectId,
    payload,
  );

  const acquiredLocks: Array<{
    lockId: string;
    kind: 'IDEMPOTENCY_KEY' | 'FINGERPRINT';
  }> = [];

  const releaseAllAcquiredLocks = async () => {
    await Promise.allSettled(
      acquiredLocks.map((lock) => resolved.releaseLock(lock.lockId)),
    );
  };

  if (normalizedIdempotencyKey) {
    const idemLockId = `idem:${String(customerObjectId)}:${normalizedIdempotencyKey}`;
    const idemLock = await resolved.acquireLock({
      lockId: idemLockId,
      customerObjectId,
      kind: 'IDEMPOTENCY_KEY',
    });

    if (idemLock.status === 'COMPLETED' && idemLock.requestId) {
      const existing = await resolved.findRequestById(idemLock.requestId);
      if (existing) {
        return toDTO(existing);
      }
      throw new AppError(
        409,
        'Duplicate pickup request detected. Please check My Requests.',
      );
    }

    if (idemLock.status !== 'ACQUIRED') {
      throw new AppError(
        409,
        'This pickup request is already being processed. Please wait a moment.',
      );
    }

    acquiredLocks.push({ lockId: idemLockId, kind: 'IDEMPOTENCY_KEY' });
  }

  const fingerprintLockId = `fp:${String(customerObjectId)}:${submissionFingerprint}`;
  const fingerprintLock = await resolved.acquireLock({
    lockId: fingerprintLockId,
    customerObjectId,
    kind: 'FINGERPRINT',
  });

  if (fingerprintLock.status !== 'ACQUIRED') {
    await releaseAllAcquiredLocks();
    throw new AppError(
      409,
      'Duplicate pickup request detected. Please check My Requests before submitting again.',
    );
  }
  acquiredLocks.push({ lockId: fingerprintLockId, kind: 'FINGERPRINT' });

  try {
    // 1. Validate active service area
    const serviceArea = await resolved.findActiveServiceArea(
      serviceAreaObjectId,
    );
    if (!serviceArea) {
      throw new AppError(400, 'Selected service area is invalid or inactive');
    }

    // 2. Validate active waste categories and build immutable snapshots
    const categoryIds = payload.wasteItems.map((i) =>
      parseObjectId(i.categoryId, 'category ID'),
    );
    const categories = await resolved.findActiveWasteCategories(categoryIds);

    if (categories.length !== categoryIds.length) {
      throw new AppError(
        400,
        'One or more selected waste categories are invalid or inactive',
      );
    }

    const categoryMap = new Map(categories.map((c) => [String(c._id), c]));

    let estimatedTotalWeight = 0;
    let estimatedTotalFee = 0;

    const wasteSnapshots: IWasteItemSnapshot[] = payload.wasteItems.map(
      (item) => {
        const category = categoryMap.get(item.categoryId);
        if (!category) {
          throw new AppError(400, 'Invalid waste category');
        }

        const weight = Number(item.estimatedWeight.toFixed(2));
        const fee = Number((weight * category.pricePerKg).toFixed(2));
        estimatedTotalWeight = Number(
          (estimatedTotalWeight + weight).toFixed(2),
        );
        estimatedTotalFee = Number((estimatedTotalFee + fee).toFixed(2));

        return {
          categoryId: category._id as mongoose.Types.ObjectId,
          categoryName: category.name,
          categoryImage: category.image,
          estimatedWeight: weight,
          pricePerKg: category.pricePerKg,
          estimatedFee: fee,
          actualWeight: null,
          finalFee: null,
          recyclableWeight: null,
          nonRecyclableWeight: null,
          processingStatus: 'PENDING',
          processingNotes: null,
          recyclingCenter: null,
          processedAt: null,
          processedBy: null,
        };
      },
    );

    const requestNumber = await resolved.generateRequestNumber();
    const pickupDate = new Date(`${payload.preferredPickupDate}T00:00:00.000Z`);

    const requestPayload = {
      requestNumber,
      customerId: customerObjectId,
      assignedOperatorId: null,
      wasteItems: wasteSnapshots,
      pickupAddress: {
        addressDetails: payload.pickupAddress.addressDetails,
        city: payload.pickupAddress.city,
        district: payload.pickupAddress.district,
        serviceAreaId: serviceArea._id as mongoose.Types.ObjectId,
        serviceAreaName: serviceArea.name,
      },
      preferredPickupDate: pickupDate,
      preferredPickupTime: payload.preferredPickupTime,
      specialInstructions: payload.specialInstructions ?? null,
      description: payload.description ?? null,
      wasteImage: payload.wasteImage ?? null,
      wasteImagePublicId:
        payload.wasteImage && payload.wasteImagePublicId
          ? payload.wasteImagePublicId
          : null,
      estimatedTotalWeight,
      estimatedTotalFee,
      idempotencyKey: normalizedIdempotencyKey ?? null,
      submissionFingerprint,
      isDemo: options.isDemo === true,
      requestStatus: 'REQUESTED' as const,
      paymentStatus: 'UNPAID' as const,
    };

    const created = await resolved.createRequestAndHistory({
      requestPayload,
      customerObjectId,
      location: `${serviceArea.name}, ${payload.pickupAddress.city}`,
    });

    await Promise.all(
      acquiredLocks.map((lock) =>
        resolved.completeLock({
          lockId: lock.lockId,
          kind: lock.kind,
          requestId: created._id as mongoose.Types.ObjectId,
        }),
      ),
    );

    return toDTO(created);
  } catch (error) {
    await releaseAllAcquiredLocks();
    if (payload.wasteImage && payload.wasteImagePublicId) {
      await resolved.deleteImage(payload.wasteImagePublicId);
    }
    throw error;
  }
};

export const createCollectionRequest = async (
  customerId: string,
  payload: CreateCollectionRequestInput,
  options: CreateCollectionRequestOptions = {},
): Promise<CollectionRequestDTO> =>
  createCollectionRequestWithDeps(customerId, payload, options);

export const listMyRequests = async (
  customerId: string,
  query: ListMyRequestsQuery,
) => {
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const filter: Record<string, unknown> = { customerId: customerObjectId };

  if (query.requestStatus) {
    filter.requestStatus = query.requestStatus;
  }
  if (query.paymentStatus) {
    filter.paymentStatus = query.paymentStatus;
  }
  if (query.search) {
    const regex = new RegExp(
      query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      'i',
    );
    filter.requestNumber = regex;
  }

  const skip = (query.page - 1) * query.limit;
  const sortDirection = query.sortOrder === 'asc' ? 1 : -1;

  const [docs, total, totalAll, requestedCount, completedCount] =
    await Promise.all([
      CollectionRequest.find(filter)
        .sort({ [query.sortBy]: sortDirection })
        .skip(skip)
        .limit(query.limit),
      CollectionRequest.countDocuments(filter),
      CollectionRequest.countDocuments({ customerId: customerObjectId }),
      CollectionRequest.countDocuments({
        customerId: customerObjectId,
        requestStatus: 'REQUESTED',
      }),
      CollectionRequest.countDocuments({
        customerId: customerObjectId,
        requestStatus: 'COMPLETED',
      }),
    ]);

  return {
    data: docs.map(toDTO),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
    stats: {
      totalRequests: totalAll,
      requestedCount,
      completedCount,
    },
  };
};

export interface GetMyRequestByIdDeps {
  findRequestById: (
    requestObjectId: mongoose.Types.ObjectId,
  ) => Promise<ICollectionRequest | null>;
  findOperatorById: (
    operatorObjectId: mongoose.Types.ObjectId,
  ) => Promise<RawOperatorRecord | null>;
  getHistory: (
    requestId: mongoose.Types.ObjectId,
  ) => Promise<RequestStatusHistoryDTO[]>;
}

const defaultGetMyRequestByIdDeps: GetMyRequestByIdDeps = {
  findRequestById: (requestObjectId) =>
    CollectionRequest.findById(requestObjectId).exec(),
  findOperatorById: (operatorObjectId) =>
    fetchOperatorRecordById(operatorObjectId),
  getHistory: (requestId) => getHistoryByRequestId(requestId),
};

async function buildCustomerRequestDetailsDTO(
  doc: ICollectionRequest,
  deps: Pick<GetMyRequestByIdDeps, 'findOperatorById' | 'getHistory'>,
): Promise<CollectionRequestDetailsDTO> {
  const [statusHistory, rawOperator] = await Promise.all([
    deps.getHistory(doc._id as mongoose.Types.ObjectId),
    doc.assignedOperatorId
      ? deps.findOperatorById(doc.assignedOperatorId)
      : Promise.resolve(null),
  ]);

  return {
    ...toDTO(doc),
    assignedOperator: toSafeOperatorSummary(rawOperator),
    statusHistory,
  };
}

export const getMyRequestByIdWithDeps = async (
  customerId: string,
  requestId: string,
  deps: Partial<GetMyRequestByIdDeps> = {},
): Promise<CollectionRequestDetailsDTO> => {
  const resolved: GetMyRequestByIdDeps = {
    ...defaultGetMyRequestByIdDeps,
    ...deps,
  };
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const doc = await resolved.findRequestById(requestObjectId);
  if (!doc) {
    throw new AppError(404, 'Collection request not found');
  }

  if (String(doc.customerId) !== String(customerObjectId)) {
    throw new AppError(
      403,
      'Forbidden: you can only view your own collection requests',
    );
  }

  return buildCustomerRequestDetailsDTO(doc, resolved);
};

export const getMyRequestById = async (
  customerId: string,
  requestId: string,
): Promise<CollectionRequestDetailsDTO> =>
  getMyRequestByIdWithDeps(customerId, requestId);

export interface CancelMyRequestDeps {
  findRequestById: (
    requestObjectId: mongoose.Types.ObjectId,
    session?: ClientSession,
  ) => Promise<ICollectionRequest | null>;
  findOperatorById: (
    operatorObjectId: mongoose.Types.ObjectId,
  ) => Promise<RawOperatorRecord | null>;
  cancelIfEligible: (params: {
    requestObjectId: mongoose.Types.ObjectId;
    customerObjectId: mongoose.Types.ObjectId;
    session?: ClientSession;
  }) => Promise<ICollectionRequest | null>;
  rollbackCancellation: (params: {
    requestObjectId: mongoose.Types.ObjectId;
    customerObjectId: mongoose.Types.ObjectId;
    previousStatus: ICollectionRequest['requestStatus'];
    stepStart: Date;
  }) => Promise<void>;
  recordCancelledHistory: (
    input: {
      requestId: mongoose.Types.ObjectId;
      status: 'CANCELLED';
      changedBy: mongoose.Types.ObjectId;
      changedByRole: 'CUSTOMER';
      note: string;
    },
    session?: ClientSession,
  ) => Promise<unknown>;
  sendNotification: typeof createNotificationSafe;
  startSession: () => Promise<ClientSession>;
  getHistory: (
    requestId: mongoose.Types.ObjectId,
  ) => Promise<RequestStatusHistoryDTO[]>;
}

const defaultCancelMyRequestDeps: CancelMyRequestDeps = {
  findRequestById: async (requestObjectId, session) => {
    const query = CollectionRequest.findById(requestObjectId);
    if (session) {
      query.session(session);
    }
    return query.exec();
  },
  cancelIfEligible: async ({ requestObjectId, customerObjectId, session }) =>
    CollectionRequest.findOneAndUpdate(
      {
        _id: requestObjectId,
        customerId: customerObjectId,
        requestStatus: { $in: CANCELLABLE_STATUS_LIST },
      },
      { $set: { requestStatus: 'CANCELLED' } },
      session ? { new: false, session } : { new: false },
    ).exec(),
  rollbackCancellation: async ({
    requestObjectId,
    customerObjectId,
    previousStatus,
    stepStart,
  }) => {
    await CollectionRequest.updateOne(
      {
        _id: requestObjectId,
        customerId: customerObjectId,
        requestStatus: 'CANCELLED',
      },
      { $set: { requestStatus: previousStatus } },
    );
    await RequestStatusHistory.deleteMany({
      requestId: requestObjectId,
      status: 'CANCELLED',
      createdAt: { $gte: stepStart },
    });
  },
  recordCancelledHistory: (input, session) =>
    recordStatusHistory(input, session),
  sendNotification: createNotificationSafe,
  findOperatorById: (operatorObjectId) =>
    fetchOperatorRecordById(operatorObjectId),
  startSession: () => mongoose.startSession(),
  getHistory: (requestId) => getHistoryByRequestId(requestId),
};

export const cancelMyRequestWithDeps = async (
  customerId: string,
  requestId: string,
  reason?: string,
  deps: Partial<CancelMyRequestDeps> = {},
): Promise<CollectionRequestDetailsDTO> => {
  const resolved: CancelMyRequestDeps = {
    ...defaultCancelMyRequestDeps,
    ...deps,
  };
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const initialDoc = await resolved.findRequestById(requestObjectId);
  if (!initialDoc) {
    throw new AppError(404, 'Collection request not found');
  }

  if (String(initialDoc.customerId) !== String(customerObjectId)) {
    throw new AppError(
      403,
      'Forbidden: you can only cancel your own collection requests',
    );
  }

  if (!CANCELLABLE_STATUSES.has(initialDoc.requestStatus)) {
    if (initialDoc.requestStatus === 'CANCELLED') {
      throw new AppError(409, 'Collection request has already been cancelled');
    }
    throw new AppError(
      400,
      `Cannot cancel a request with status ${initialDoc.requestStatus}`,
    );
  }

  const runCancellation = async (
    session?: ClientSession,
    onCancelled?: (previous: ICollectionRequest) => void,
  ): Promise<{
    previousDoc: ICollectionRequest;
    updatedDoc: ICollectionRequest;
  }> => {
    const previousDoc = await resolved.cancelIfEligible({
      requestObjectId,
      customerObjectId,
      session,
    });

    if (!previousDoc) {
      const latest = await resolved.findRequestById(requestObjectId, session);
      if (!latest) {
        throw new AppError(404, 'Collection request not found');
      }
      if (String(latest.customerId) !== String(customerObjectId)) {
        throw new AppError(
          403,
          'Forbidden: you can only cancel your own collection requests',
        );
      }
      throw new AppError(
        409,
        `Cannot cancel request: current status is already ${latest.requestStatus}`,
      );
    }

    onCancelled?.(previousDoc);

    await resolved.recordCancelledHistory(
      {
        requestId: previousDoc._id as mongoose.Types.ObjectId,
        status: 'CANCELLED',
        changedBy: customerObjectId,
        changedByRole: 'CUSTOMER',
        note: reason || 'Cancelled by customer',
      },
      session,
    );

    const updatedDoc =
      (await resolved.findRequestById(requestObjectId, session)) ?? previousDoc;

    return { previousDoc, updatedDoc };
  };

  let txResult: {
    previousDoc: ICollectionRequest;
    updatedDoc: ICollectionRequest;
  } | null = null;

  const session = await resolved.startSession();
  try {
    try {
      await session.withTransaction(async () => {
        txResult = await runCancellation(session);
      });
    } catch (txError) {
      if (!isTransactionUnsupportedError(txError)) {
        throw txError;
      }

      // Safe fallback for standalone MongoDB without replica-set transactions
      const stepStart = new Date();
      let cancelledByThisCall: ICollectionRequest | null = null;
      try {
        txResult = await runCancellation(undefined, (prev) => {
          cancelledByThisCall = prev;
        });
      } catch (standaloneErr) {
        if (cancelledByThisCall) {
          const rollbackSource: ICollectionRequest = cancelledByThisCall;
          await resolved.rollbackCancellation({
            requestObjectId,
            customerObjectId,
            previousStatus: rollbackSource.requestStatus,
            stepStart,
          });
        }
        throw standaloneErr;
      }
    }
  } finally {
    await session.endSession();
  }

  if (!txResult) {
    throw new AppError(500, 'Failed to cancel collection request');
  }

  const finalResult: {
    previousDoc: ICollectionRequest;
    updatedDoc: ICollectionRequest;
  } = txResult;

  const { previousDoc, updatedDoc } = finalResult;

  if (
    previousDoc.assignedOperatorId &&
    (previousDoc.requestStatus === 'APPROVED' ||
      previousDoc.requestStatus === 'SCHEDULED')
  ) {
    await resolved.sendNotification({
      userId: previousDoc.assignedOperatorId,
      title: 'Pickup Cancelled by Customer',
      message: `Customer cancelled pickup request ${previousDoc.requestNumber}.`,
      type: 'STATUS_UPDATE',
      relatedRequestId: previousDoc._id as mongoose.Types.ObjectId,
    });
  }

  return buildCustomerRequestDetailsDTO(updatedDoc, resolved);
};

export const cancelMyRequest = async (
  customerId: string,
  requestId: string,
  reason?: string,
): Promise<CollectionRequestDetailsDTO> =>
  cancelMyRequestWithDeps(customerId, requestId, reason);
