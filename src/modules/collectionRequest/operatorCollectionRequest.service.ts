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
import {
  CollectionRequest,
  type ICollectionRequest,
} from './collectionRequest.model.js';
import type { SafeUserSummary } from './adminCollectionRequest.service.js';
import type {
  ListOperatorRequestsQuery,
  ProcessRecyclingInput,
  RecordCollectionInput,
  SchedulePickupInput,
} from './operatorCollectionRequest.validation.js';

export interface OperatorWasteCategoryStat {
  categoryName: string;
  collectedWeight: number;
  recyclableWeight: number;
  nonRecyclableWeight: number;
  itemCount: number;
}

export interface OperatorDashboardStats {
  totalAssigned: number;
  approved: number;
  scheduled: number;
  collected: number;
  collectedRequests: number;
  awaitingPayment: number;
  paidAwaitingProcessing: number;
  pendingRequests: number;
  completed: number;
  totalCollectedWeight: number;
  totalRecyclableWeight: number;
  totalNonRecyclableWeight: number;
  requestsByStatus: Array<{ status: string; count: number }>;
  wasteCategoryDistribution: OperatorWasteCategoryStat[];
}

export interface OperatorCollectionRequestDTO {
  id: string;
  requestNumber: string;
  customerId: string;
  customer: SafeUserSummary | null;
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
  requestStatus: string;
  paymentStatus: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OperatorCollectionRequestDetailsDTO
  extends OperatorCollectionRequestDTO {
  statusHistory: RequestStatusHistoryDTO[];
}

function parseObjectId(id: string, label = 'ID'): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(id);
}

async function fetchCustomerSummaries(
  ids: mongoose.Types.ObjectId[],
): Promise<Map<string, SafeUserSummary>> {
  const map = new Map<string, SafeUserSummary>();
  const db = mongoose.connection.db;
  if (!db || ids.length === 0) return map;

  const uniqueIds = Array.from(
    new Map(ids.map((id) => [String(id), id])).values(),
  );

  const docs = await db
    .collection('users')
    .find(
      { _id: { $in: uniqueIds } },
      { projection: { _id: 1, name: 1, email: 1, phone: 1 } },
    )
    .toArray();

  for (const doc of docs) {
    map.set(String(doc._id), {
      id: String(doc._id),
      name: typeof doc.name === 'string' ? doc.name : '',
      email: typeof doc.email === 'string' ? doc.email : '',
      phone: typeof doc.phone === 'string' ? doc.phone : null,
    });
  }

  return map;
}

function toOperatorDTO(
  doc: ICollectionRequest,
  customerMap: Map<string, SafeUserSummary>,
): OperatorCollectionRequestDTO {
  const customerId = String(doc.customerId);
  return {
    id: String(doc._id),
    requestNumber: doc.requestNumber,
    customerId,
    customer: customerMap.get(customerId) ?? null,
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
      actualWeight: item.actualWeight,
      finalFee: item.finalFee ?? null,
      recyclableWeight: item.recyclableWeight,
      nonRecyclableWeight: item.nonRecyclableWeight,
      processingStatus: item.processingStatus,
      processingNotes: item.processingNotes,
      recyclingCenter: item.recyclingCenter ?? null,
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
    specialInstructions: doc.specialInstructions,
    description: doc.description,
    wasteImage: doc.wasteImage,
    estimatedTotalWeight: doc.estimatedTotalWeight,
    estimatedTotalFee: doc.estimatedTotalFee,
    actualTotalWeight: doc.actualTotalWeight,
    finalTotalFee: doc.finalTotalFee,
    collectionProofImage: doc.collectionProofImage,
    collectionNotes: doc.collectionNotes,
    collectionDate: doc.collectionDate,
    requestStatus: doc.requestStatus,
    paymentStatus: doc.paymentStatus,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export interface GetOperatorDashboardStatsDeps {
  aggregateStatusCounts: (
    operatorObjectId: mongoose.Types.ObjectId,
  ) => Promise<Array<{ _id: string; count: number }>>;
  aggregateWeights: (
    operatorObjectId: mongoose.Types.ObjectId,
  ) => Promise<
    Array<{
      _id: null;
      totalCollectedWeight: number;
      totalRecyclableWeight: number;
      totalNonRecyclableWeight: number;
    }>
  >;
  countPaidAwaitingProcessing: (
    operatorObjectId: mongoose.Types.ObjectId,
  ) => Promise<number>;
  aggregateWasteCategories: (
    operatorObjectId: mongoose.Types.ObjectId,
  ) => Promise<
    Array<{
      _id: string;
      categoryName: string;
      collectedWeight: number;
      recyclableWeight: number;
      nonRecyclableWeight: number;
      itemCount: number;
    }>
  >;
}

const defaultGetOperatorDashboardStatsDeps: GetOperatorDashboardStatsDeps = {
  async aggregateStatusCounts(operatorObjectId) {
    return CollectionRequest.aggregate<{
      _id: string;
      count: number;
    }>([
      { $match: { assignedOperatorId: operatorObjectId } },
      { $group: { _id: '$requestStatus', count: { $sum: 1 } } },
    ]);
  },
  async aggregateWeights(operatorObjectId) {
    return CollectionRequest.aggregate<{
      _id: null;
      totalCollectedWeight: number;
      totalRecyclableWeight: number;
      totalNonRecyclableWeight: number;
    }>([
      { $match: { assignedOperatorId: operatorObjectId } },
      {
        $project: {
          actualTotalWeight: { $ifNull: ['$actualTotalWeight', 0] },
          recyclableSum: {
            $sum: {
              $map: {
                input: '$wasteItems',
                as: 'item',
                in: { $ifNull: ['$$item.recyclableWeight', 0] },
              },
            },
          },
          nonRecyclableSum: {
            $sum: {
              $map: {
                input: '$wasteItems',
                as: 'item',
                in: { $ifNull: ['$$item.nonRecyclableWeight', 0] },
              },
            },
          },
        },
      },
      {
        $group: {
          _id: null,
          totalCollectedWeight: { $sum: '$actualTotalWeight' },
          totalRecyclableWeight: { $sum: '$recyclableSum' },
          totalNonRecyclableWeight: { $sum: '$nonRecyclableSum' },
        },
      },
    ]);
  },
  async countPaidAwaitingProcessing(operatorObjectId) {
    return CollectionRequest.countDocuments({
      assignedOperatorId: operatorObjectId,
      requestStatus: 'PAID',
      paymentStatus: 'PAID',
    });
  },
  async aggregateWasteCategories(operatorObjectId) {
    return CollectionRequest.aggregate<{
      _id: string;
      categoryName: string;
      collectedWeight: number;
      recyclableWeight: number;
      nonRecyclableWeight: number;
      itemCount: number;
    }>([
      {
        $match: {
          assignedOperatorId: operatorObjectId,
          requestStatus: {
            $in: ['COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED'],
          },
        },
      },
      { $unwind: '$wasteItems' },
      {
        $group: {
          _id: { $toString: '$wasteItems.categoryId' },
          categoryName: { $first: '$wasteItems.categoryName' },
          collectedWeight: {
            $sum: { $ifNull: ['$wasteItems.actualWeight', 0] },
          },
          recyclableWeight: {
            $sum: { $ifNull: ['$wasteItems.recyclableWeight', 0] },
          },
          nonRecyclableWeight: {
            $sum: { $ifNull: ['$wasteItems.nonRecyclableWeight', 0] },
          },
          itemCount: { $sum: 1 },
        },
      },
      { $sort: { collectedWeight: -1, categoryName: 1 } },
    ]);
  },
};

export async function getOperatorDashboardStatsWithDeps(
  operatorId: string,
  deps: GetOperatorDashboardStatsDeps = defaultGetOperatorDashboardStatsDeps,
): Promise<OperatorDashboardStats> {
  const operatorObjectId = parseObjectId(operatorId, 'operator ID');

  const [grouped, weightAgg, paidAwaitingProcessing, categoryAgg] =
    await Promise.all([
      deps.aggregateStatusCounts(operatorObjectId),
      deps.aggregateWeights(operatorObjectId),
      deps.countPaidAwaitingProcessing(operatorObjectId),
      deps.aggregateWasteCategories(operatorObjectId),
    ]);

  const counts = new Map(grouped.map((g) => [g._id, g.count]));
  const totalAssigned = grouped.reduce((sum, g) => sum + g.count, 0);
  const approved = counts.get('APPROVED') ?? 0;
  const scheduled = counts.get('SCHEDULED') ?? 0;
  const collected = counts.get('COLLECTED') ?? 0;
  const awaitingPayment = counts.get('AWAITING_PAYMENT') ?? 0;
  const paid = counts.get('PAID') ?? 0;
  const completed = counts.get('COMPLETED') ?? 0;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const weightRow = weightAgg[0] ?? {
    totalCollectedWeight: 0,
    totalRecyclableWeight: 0,
    totalNonRecyclableWeight: 0,
  };

  return {
    totalAssigned,
    approved,
    scheduled,
    collected,
    collectedRequests: collected + awaitingPayment + paid + completed,
    awaitingPayment,
    paidAwaitingProcessing,
    pendingRequests: approved + scheduled,
    completed,
    totalCollectedWeight: round2(weightRow.totalCollectedWeight),
    totalRecyclableWeight: round2(weightRow.totalRecyclableWeight),
    totalNonRecyclableWeight: round2(weightRow.totalNonRecyclableWeight),
    requestsByStatus: [
      'APPROVED',
      'SCHEDULED',
      'COLLECTED',
      'AWAITING_PAYMENT',
      'PAID',
      'COMPLETED',
      'CANCELLED',
    ].map((status) => ({
      status,
      count: counts.get(status) ?? 0,
    })),
    wasteCategoryDistribution: categoryAgg.map((item) => ({
      categoryName: item.categoryName || 'Unknown Category',
      collectedWeight: round2(item.collectedWeight),
      recyclableWeight: round2(item.recyclableWeight),
      nonRecyclableWeight: round2(item.nonRecyclableWeight),
      itemCount: item.itemCount,
    })),
  };
}

export const getOperatorDashboardStats = async (
  operatorId: string,
): Promise<OperatorDashboardStats> =>
  getOperatorDashboardStatsWithDeps(
    operatorId,
    defaultGetOperatorDashboardStatsDeps,
  );

export const listOperatorRequests = async (
  operatorId: string,
  query: ListOperatorRequestsQuery,
) => {
  const operatorObjectId = parseObjectId(operatorId, 'operator ID');
  const filter: Record<string, unknown> = {
    assignedOperatorId: operatorObjectId,
  };

  if (query.requestStatus) filter.requestStatus = query.requestStatus;
  if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
  if (query.search) {
    filter.requestNumber = new RegExp(
      query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      'i',
    );
  }

  const skip = (query.page - 1) * query.limit;
  const sortDirection = query.sortOrder === 'asc' ? 1 : -1;

  const [docs, total] = await Promise.all([
    CollectionRequest.find(filter)
      .sort({ [query.sortBy]: sortDirection })
      .skip(skip)
      .limit(query.limit),
    CollectionRequest.countDocuments(filter),
  ]);

  const customerMap = await fetchCustomerSummaries(
    docs.map((d) => d.customerId),
  );

  return {
    data: docs.map((d) => toOperatorDTO(d, customerMap)),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
};

export const getOperatorRequestById = async (
  operatorId: string,
  requestId: string,
): Promise<OperatorCollectionRequestDetailsDTO> => {
  const operatorObjectId = parseObjectId(operatorId, 'operator ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const doc = await CollectionRequest.findById(requestObjectId);
  if (!doc) {
    throw new AppError(404, 'Collection request not found');
  }

  if (
    !doc.assignedOperatorId ||
    String(doc.assignedOperatorId) !== String(operatorObjectId)
  ) {
    throw new AppError(
      403,
      'Forbidden: this collection request is not assigned to you',
    );
  }

  const [customerMap, statusHistory] = await Promise.all([
    fetchCustomerSummaries([doc.customerId]),
    getHistoryByRequestId(doc._id as mongoose.Types.ObjectId),
  ]);

  return {
    ...toOperatorDTO(doc, customerMap),
    statusHistory,
  };
};

export const schedulePickup = async (
  operatorId: string,
  requestId: string,
  payload: SchedulePickupInput,
): Promise<OperatorCollectionRequestDetailsDTO> => {
  const operatorObjectId = parseObjectId(operatorId, 'operator ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');
  const scheduledDate = new Date(`${payload.scheduledDate}T00:00:00.000Z`);

  const updated = await CollectionRequest.findOneAndUpdate(
    {
      _id: requestObjectId,
      assignedOperatorId: operatorObjectId,
      requestStatus: 'APPROVED',
    },
    {
      $set: {
        requestStatus: 'SCHEDULED',
        preferredPickupDate: scheduledDate,
        preferredPickupTime: payload.scheduledTime,
      },
    },
    { new: true },
  );

  if (!updated) {
    const existing = await CollectionRequest.findById(requestObjectId, {
      assignedOperatorId: 1,
      requestStatus: 1,
    });
    if (!existing) {
      throw new AppError(404, 'Collection request not found');
    }
    if (
      !existing.assignedOperatorId ||
      String(existing.assignedOperatorId) !== String(operatorObjectId)
    ) {
      throw new AppError(
        403,
        'Forbidden: this collection request is not assigned to you',
      );
    }
    throw new AppError(
      400,
      `Cannot schedule request with status ${existing.requestStatus}. Only APPROVED requests can be scheduled.`,
    );
  }

  await RequestStatusHistory.create({
    requestId: updated._id,
    status: 'SCHEDULED',
    changedBy: operatorObjectId,
    changedByRole: 'OPERATOR',
    note:
      payload.note ||
      `Pickup scheduled for ${payload.scheduledDate} (${payload.scheduledTime})`,
  });

  await createNotificationSafe({
    userId: updated.customerId,
    title: 'Pickup Scheduled',
    message: `Your pickup request ${updated.requestNumber} is scheduled for ${payload.scheduledDate} (${payload.scheduledTime}).`,
    type: 'STATUS_UPDATE',
    relatedRequestId: updated._id as mongoose.Types.ObjectId,
  });

  return getOperatorRequestById(operatorId, String(updated._id));
};

export function calculateCollectionFinancials(
  snapshots: ICollectionRequest['wasteItems'],
  submittedItems: RecordCollectionInput['wasteItems'],
) {
  const submittedMap = new Map(
    submittedItems.map((i) => [i.categoryId, i.actualWeight]),
  );

  let actualTotalWeight = 0;
  let finalTotalFee = 0;

  const updatedWasteItems = snapshots.map((snapshot) => {
    const catIdStr = String(snapshot.categoryId);
    const submittedWeight = submittedMap.get(catIdStr);
    if (submittedWeight === undefined) {
      throw new AppError(
        400,
        `Missing actual weight for category ${snapshot.categoryName}`,
      );
    }

    const actualWeight = Number(submittedWeight.toFixed(2));
    // Always use the immutable pricePerKg stored in the request snapshot
    const finalItemFee = Number(
      (actualWeight * snapshot.pricePerKg).toFixed(2),
    );

    actualTotalWeight = Number((actualTotalWeight + actualWeight).toFixed(2));
    finalTotalFee = Number((finalTotalFee + finalItemFee).toFixed(2));

    return {
      categoryId: snapshot.categoryId,
      categoryName: snapshot.categoryName,
      categoryImage: snapshot.categoryImage,
      estimatedWeight: snapshot.estimatedWeight,
      pricePerKg: snapshot.pricePerKg,
      estimatedFee: snapshot.estimatedFee,
      actualWeight,
      finalFee: finalItemFee,
      recyclableWeight: snapshot.recyclableWeight,
      nonRecyclableWeight: snapshot.nonRecyclableWeight,
      processingStatus: snapshot.processingStatus,
      processingNotes: snapshot.processingNotes,
    };
  });

  return {
    updatedWasteItems,
    actualTotalWeight,
    finalTotalFee,
  };
}

export const recordCollection = async (
  operatorId: string,
  requestId: string,
  payload: RecordCollectionInput,
): Promise<OperatorCollectionRequestDetailsDTO> => {
  const operatorObjectId = parseObjectId(operatorId, 'operator ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const cleanupProofOnFailure = async () => {
    if (payload.collectionProofPublicId) {
      await deleteCloudinaryImage(payload.collectionProofPublicId);
    }
  };

  const existing = await CollectionRequest.findById(requestObjectId);
  if (!existing) {
    await cleanupProofOnFailure();
    throw new AppError(404, 'Collection request not found');
  }

  if (
    !existing.assignedOperatorId ||
    String(existing.assignedOperatorId) !== String(operatorObjectId)
  ) {
    await cleanupProofOnFailure();
    throw new AppError(
      403,
      'Forbidden: this collection request is not assigned to you',
    );
  }

  if (existing.requestStatus !== 'SCHEDULED') {
    await cleanupProofOnFailure();
    throw new AppError(
      400,
      `Cannot record collection for request with status ${existing.requestStatus}. Only SCHEDULED requests can be collected.`,
    );
  }

  if (payload.wasteItems.length !== existing.wasteItems.length) {
    await cleanupProofOnFailure();
    throw new AppError(
      400,
      'Actual weight must be provided for every waste category in this request',
    );
  }

  const { updatedWasteItems, actualTotalWeight, finalTotalFee } =
    calculateCollectionFinancials(existing.wasteItems, payload.wasteItems);

  const now = new Date();
  const runCollectionTransitions = async (session?: ClientSession) => {
    // Step 1: Atomic transition SCHEDULED -> COLLECTED
    const collectedDoc = await CollectionRequest.findOneAndUpdate(
      {
        _id: requestObjectId,
        assignedOperatorId: operatorObjectId,
        requestStatus: 'SCHEDULED',
      },
      {
        $set: {
          wasteItems: updatedWasteItems,
          actualTotalWeight,
          finalTotalFee,
          collectionProofImage: payload.collectionProofImage ?? null,
          collectionNotes: payload.collectionNotes ?? null,
          collectionDate: now,
          requestStatus: 'COLLECTED',
        },
      },
      { new: true, session },
    );

    if (!collectedDoc) {
      throw new AppError(
        409,
        'Collection has already been recorded or request status changed',
      );
    }

    await recordStatusHistory(
      {
        requestId: collectedDoc._id as mongoose.Types.ObjectId,
        status: 'COLLECTED',
        changedBy: operatorObjectId,
        changedByRole: 'OPERATOR',
        note: `Waste collected and weighed (${actualTotalWeight} kg).`,
      },
      session,
    );

    // Step 2: Transition COLLECTED -> AWAITING_PAYMENT
    const awaitingPaymentDoc = await CollectionRequest.findOneAndUpdate(
      {
        _id: requestObjectId,
        assignedOperatorId: operatorObjectId,
        requestStatus: 'COLLECTED',
      },
      {
        $set: {
          requestStatus: 'AWAITING_PAYMENT',
        },
      },
      { new: true, session },
    );

    if (!awaitingPaymentDoc) {
      throw new AppError(
        500,
        'Failed to transition collected request to AWAITING_PAYMENT',
      );
    }

    await recordStatusHistory(
      {
        requestId: awaitingPaymentDoc._id as mongoose.Types.ObjectId,
        status: 'AWAITING_PAYMENT',
        changedBy: operatorObjectId,
        changedByRole: 'OPERATOR',
        note: `Final fee calculated (৳${finalTotalFee.toFixed(2)}). Awaiting customer payment.`,
      },
      session,
    );

    return awaitingPaymentDoc;
  };

  let finalDoc: ICollectionRequest | undefined;
  const session = await mongoose.startSession();
  try {
    try {
      await session.withTransaction(async () => {
        finalDoc = await runCollectionTransitions(session);
      });
    } catch (txError) {
      const isTxUnsupported =
        txError instanceof Error &&
        (txError.message.includes('Transaction numbers are only allowed') ||
          txError.message.includes('replica set'));

      if (!isTxUnsupported) {
        await cleanupProofOnFailure();
        throw txError;
      }

      // Safe fallback for standalone MongoDB without replica set
      const stepStart = new Date();
      try {
        finalDoc = await runCollectionTransitions();
      } catch (standaloneErr) {
        await CollectionRequest.updateOne(
          {
            _id: requestObjectId,
            assignedOperatorId: operatorObjectId,
            requestStatus: { $in: ['COLLECTED', 'AWAITING_PAYMENT'] },
          },
          {
            $set: {
              wasteItems: existing.wasteItems,
              actualTotalWeight: existing.actualTotalWeight,
              finalTotalFee: existing.finalTotalFee,
              collectionProofImage: existing.collectionProofImage,
              collectionNotes: existing.collectionNotes,
              collectionDate: existing.collectionDate,
              requestStatus: 'SCHEDULED',
            },
          },
        );
        await RequestStatusHistory.deleteMany({
          requestId: requestObjectId,
          status: { $in: ['COLLECTED', 'AWAITING_PAYMENT'] },
          createdAt: { $gte: stepStart },
        });
        await cleanupProofOnFailure();
        throw standaloneErr;
      }
    }
  } finally {
    await session.endSession();
  }

  if (!finalDoc) {
    await cleanupProofOnFailure();
    throw new AppError(500, 'Failed to record collection');
  }

  await createNotificationSafe({
    userId: finalDoc.customerId,
    title: 'Waste Collected — Payment Pending',
    message: `Your waste for request ${finalDoc.requestNumber} has been collected (${actualTotalWeight} kg). Final fee is ৳${finalTotalFee.toFixed(2)}. Please complete payment.`,
    type: 'PAYMENT',
    relatedRequestId: finalDoc._id as mongoose.Types.ObjectId,
  });

  return getOperatorRequestById(operatorId, String(finalDoc._id));
};

export interface ProcessRecyclingDeps {
  findRequestById: (
    requestObjectId: mongoose.Types.ObjectId,
  ) => Promise<ICollectionRequest | null>;
  applyCategoryProcessing: (params: {
    requestObjectId: mongoose.Types.ObjectId;
    operatorObjectId: mongoose.Types.ObjectId;
    elemMatchPreconditions: Record<string, unknown>[];
    setFields: Record<string, unknown>;
    arrayFilters: Record<string, unknown>[];
    session?: ClientSession;
  }) => Promise<ICollectionRequest | null>;
  markRequestCompleted: (params: {
    requestObjectId: mongoose.Types.ObjectId;
    operatorObjectId: mongoose.Types.ObjectId;
    session?: ClientSession;
  }) => Promise<ICollectionRequest | null>;
  rollbackCategoryProcessing: (params: {
    requestObjectId: mongoose.Types.ObjectId;
    operatorObjectId: mongoose.Types.ObjectId;
    rollbackSetFields: Record<string, unknown>;
    rollbackArrayFilters: Record<string, unknown>[];
    revertCompleted: boolean;
    stepStart: Date;
  }) => Promise<void>;
  recordCompletedHistory: (
    input: {
      requestId: mongoose.Types.ObjectId;
      status: 'COMPLETED';
      changedBy: mongoose.Types.ObjectId;
      changedByRole: 'OPERATOR';
      note: string;
    },
    session?: ClientSession,
  ) => Promise<unknown>;
  sendNotification: typeof createNotificationSafe;
  startSession: () => Promise<ClientSession>;
  loadDetails: (
    operatorId: string,
    requestId: string,
  ) => Promise<OperatorCollectionRequestDetailsDTO>;
}

const defaultProcessRecyclingDeps: ProcessRecyclingDeps = {
  findRequestById: (requestObjectId) =>
    CollectionRequest.findById(requestObjectId),
  applyCategoryProcessing: ({
    requestObjectId,
    operatorObjectId,
    elemMatchPreconditions,
    setFields,
    arrayFilters,
    session,
  }) =>
    CollectionRequest.findOneAndUpdate(
      {
        _id: requestObjectId,
        assignedOperatorId: operatorObjectId,
        requestStatus: 'PAID',
        paymentStatus: 'PAID',
        $and: elemMatchPreconditions,
      },
      { $set: setFields },
      { new: true, arrayFilters, session },
    ),
  markRequestCompleted: ({ requestObjectId, operatorObjectId, session }) =>
    CollectionRequest.findOneAndUpdate(
      {
        _id: requestObjectId,
        assignedOperatorId: operatorObjectId,
        requestStatus: 'PAID',
        paymentStatus: 'PAID',
        wasteItems: {
          $not: { $elemMatch: { processingStatus: { $ne: 'PROCESSED' } } },
        },
      },
      { $set: { requestStatus: 'COMPLETED' } },
      { new: true, session },
    ),
  rollbackCategoryProcessing: async ({
    requestObjectId,
    operatorObjectId,
    rollbackSetFields,
    rollbackArrayFilters,
    revertCompleted,
    stepStart,
  }) => {
    await CollectionRequest.updateOne(
      {
        _id: requestObjectId,
        assignedOperatorId: operatorObjectId,
      },
      {
        $set: rollbackSetFields,
      },
      { arrayFilters: rollbackArrayFilters },
    );
    if (revertCompleted) {
      await CollectionRequest.updateOne(
        {
          _id: requestObjectId,
          assignedOperatorId: operatorObjectId,
          requestStatus: 'COMPLETED',
        },
        { $set: { requestStatus: 'PAID' } },
      );
      await RequestStatusHistory.deleteMany({
        requestId: requestObjectId,
        status: 'COMPLETED',
        createdAt: { $gte: stepStart },
      });
    }
  },
  recordCompletedHistory: (input, session) =>
    recordStatusHistory(input, session),
  sendNotification: createNotificationSafe,
  startSession: () => mongoose.startSession(),
  loadDetails: (operatorId, requestId) =>
    getOperatorRequestById(operatorId, requestId),
};

export const processRecyclingWithDeps = async (
  operatorId: string,
  requestId: string,
  payload: ProcessRecyclingInput,
  deps: Partial<ProcessRecyclingDeps> = {},
): Promise<OperatorCollectionRequestDetailsDTO> => {
  const resolved: ProcessRecyclingDeps = {
    ...defaultProcessRecyclingDeps,
    ...deps,
  };
  const operatorObjectId = parseObjectId(operatorId, 'operator ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const existing = await resolved.findRequestById(requestObjectId);
  if (!existing) {
    throw new AppError(404, 'Collection request not found');
  }

  if (
    !existing.assignedOperatorId ||
    String(existing.assignedOperatorId) !== String(operatorObjectId)
  ) {
    throw new AppError(
      403,
      'Forbidden: this collection request is not assigned to you',
    );
  }

  if (existing.paymentStatus !== 'PAID' || existing.requestStatus !== 'PAID') {
    throw new AppError(
      400,
      `Cannot process recycling for request with status ${existing.requestStatus} and paymentStatus ${existing.paymentStatus}. Request must be PAID.`,
    );
  }

  const itemMap = new Map(
    existing.wasteItems.map((w) => [String(w.categoryId), w]),
  );

  for (const submitted of payload.wasteItems) {
    const snapshot = itemMap.get(submitted.categoryId);
    if (!snapshot) {
      throw new AppError(
        400,
        `Unknown waste category ID: ${submitted.categoryId}`,
      );
    }

    if (snapshot.processingStatus === 'PROCESSED') {
      throw new AppError(
        409,
        `Category ${snapshot.categoryName} has already been processed`,
      );
    }

    if (snapshot.actualWeight === null || snapshot.actualWeight === undefined) {
      throw new AppError(
        400,
        `Actual collected weight is missing for category ${snapshot.categoryName}`,
      );
    }

    const recyclable = Number(submitted.recyclableWeight.toFixed(2));
    const nonRecyclable = Number(submitted.nonRecyclableWeight.toFixed(2));
    const sum = Number((recyclable + nonRecyclable).toFixed(2));
    const savedActual = Number(snapshot.actualWeight.toFixed(2));

    if (Math.abs(sum - savedActual) > 0.01) {
      throw new AppError(
        400,
        `For ${snapshot.categoryName}, recyclableWeight (${recyclable}) + nonRecyclableWeight (${nonRecyclable}) must equal actual collected weight (${savedActual} kg)`,
      );
    }
  }

  const now = new Date();
  const elemMatchPreconditions: Record<string, unknown>[] = [];
  const setFields: Record<string, unknown> = {};
  const arrayFilters: Record<string, unknown>[] = [];
  const rollbackSetFields: Record<string, unknown> = {};
  const rollbackArrayFilters: Record<string, unknown>[] = [];

  payload.wasteItems.forEach((sub, idx) => {
    const alias = `item${idx}`;
    const catObjectId = new mongoose.Types.ObjectId(sub.categoryId);
    const snapshot = itemMap.get(sub.categoryId);

    elemMatchPreconditions.push({
      wasteItems: {
        $elemMatch: {
          categoryId: catObjectId,
          processingStatus: 'PENDING',
        },
      },
    });

    setFields[`wasteItems.$[${alias}].recyclableWeight`] = Number(
      sub.recyclableWeight.toFixed(2),
    );
    setFields[`wasteItems.$[${alias}].nonRecyclableWeight`] = Number(
      sub.nonRecyclableWeight.toFixed(2),
    );
    setFields[`wasteItems.$[${alias}].processingStatus`] = 'PROCESSED';
    setFields[`wasteItems.$[${alias}].processingNotes`] =
      sub.processingNotes ?? null;
    setFields[`wasteItems.$[${alias}].recyclingCenter`] =
      sub.recyclingCenter ?? null;
    setFields[`wasteItems.$[${alias}].processedAt`] = now;
    setFields[`wasteItems.$[${alias}].processedBy`] = operatorObjectId;

    arrayFilters.push({
      [`${alias}.categoryId`]: catObjectId,
      [`${alias}.processingStatus`]: 'PENDING',
    });

    rollbackSetFields[`wasteItems.$[${alias}].recyclableWeight`] =
      snapshot?.recyclableWeight ?? null;
    rollbackSetFields[`wasteItems.$[${alias}].nonRecyclableWeight`] =
      snapshot?.nonRecyclableWeight ?? null;
    rollbackSetFields[`wasteItems.$[${alias}].processingStatus`] =
      snapshot?.processingStatus ?? 'PENDING';
    rollbackSetFields[`wasteItems.$[${alias}].processingNotes`] =
      snapshot?.processingNotes ?? null;
    rollbackSetFields[`wasteItems.$[${alias}].recyclingCenter`] =
      snapshot?.recyclingCenter ?? null;
    rollbackSetFields[`wasteItems.$[${alias}].processedAt`] =
      snapshot?.processedAt ?? null;
    rollbackSetFields[`wasteItems.$[${alias}].processedBy`] =
      snapshot?.processedBy ?? null;

    rollbackArrayFilters.push({
      [`${alias}.categoryId`]: catObjectId,
      [`${alias}.processingStatus`]: 'PROCESSED',
    });
  });

  const runProcessingTransitions = async (
    session?: ClientSession,
    onCompletedFlag?: () => void,
  ): Promise<{
    updated: ICollectionRequest;
    completedNow: boolean;
  }> => {
    const updated = await resolved.applyCategoryProcessing({
      requestObjectId,
      operatorObjectId,
      elemMatchPreconditions,
      setFields,
      arrayFilters,
      session,
    });

    if (!updated) {
      const latest = await resolved.findRequestById(requestObjectId);
      if (!latest) {
        throw new AppError(404, 'Collection request not found');
      }
      if (
        !latest.assignedOperatorId ||
        String(latest.assignedOperatorId) !== String(operatorObjectId)
      ) {
        throw new AppError(
          403,
          'Forbidden: this collection request is not assigned to you',
        );
      }
      throw new AppError(
        409,
        'One or more categories have already been processed or request status changed',
      );
    }

    const allProcessed = updated.wasteItems.every(
      (item) => item.processingStatus === 'PROCESSED',
    );

    if (!allProcessed) {
      return { updated, completedNow: false };
    }

    const completedDoc = await resolved.markRequestCompleted({
      requestObjectId,
      operatorObjectId,
      session,
    });

    if (!completedDoc) {
      return { updated, completedNow: false };
    }

    onCompletedFlag?.();

    await resolved.recordCompletedHistory(
      {
        requestId: completedDoc._id as mongoose.Types.ObjectId,
        status: 'COMPLETED',
        changedBy: operatorObjectId,
        changedByRole: 'OPERATOR',
        note: 'All waste categories processed and recycled. Request completed.',
      },
      session,
    );

    return { updated: completedDoc, completedNow: true };
  };

  let result: { updated: ICollectionRequest; completedNow: boolean } | null =
    null;
  const session = await resolved.startSession();
  try {
    try {
      await session.withTransaction(async () => {
        result = await runProcessingTransitions(session);
      });
    } catch (txError) {
      const isTxUnsupported =
        txError instanceof Error &&
        (txError.message.includes('Transaction numbers are only allowed') ||
          txError.message.includes('replica set'));

      if (!isTxUnsupported) {
        throw txError;
      }

      const stepStart = new Date();
      let markedCompleted = false;
      try {
        result = await runProcessingTransitions(undefined, () => {
          markedCompleted = true;
        });
      } catch (standaloneErr) {
        await resolved.rollbackCategoryProcessing({
          requestObjectId,
          operatorObjectId,
          rollbackSetFields,
          rollbackArrayFilters,
          revertCompleted: markedCompleted,
          stepStart,
        });
        throw standaloneErr;
      }
    }
  } finally {
    await session.endSession();
  }

  if (!result) {
    throw new AppError(500, 'Failed to process recycling details');
  }

  const finalResult: { updated: ICollectionRequest; completedNow: boolean } =
    result;

  if (finalResult.completedNow) {
    await Promise.all([
      resolved.sendNotification({
        userId: finalResult.updated.customerId,
        title: 'Recycling Completed',
        message: `All waste categories for your request ${finalResult.updated.requestNumber} have been processed and completed.`,
        type: 'STATUS_UPDATE',
        relatedRequestId: finalResult.updated._id as mongoose.Types.ObjectId,
      }),
      resolved.sendNotification({
        userId: operatorObjectId,
        title: 'Request Completed',
        message: `You have completed recycling processing for request ${finalResult.updated.requestNumber}.`,
        type: 'STATUS_UPDATE',
        relatedRequestId: finalResult.updated._id as mongoose.Types.ObjectId,
      }),
    ]);
  }

  return resolved.loadDetails(operatorId, String(finalResult.updated._id));
};

export const processRecycling = async (
  operatorId: string,
  requestId: string,
  payload: ProcessRecyclingInput,
): Promise<OperatorCollectionRequestDetailsDTO> =>
  processRecyclingWithDeps(operatorId, requestId, payload);
