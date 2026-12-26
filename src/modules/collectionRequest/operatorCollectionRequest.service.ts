import mongoose from 'mongoose';
import AppError from '../../errors/AppError.js';
import { deleteCloudinaryImage } from '../../utils/cloudinary.js';
import { createNotificationSafe } from '../notification/notification.service.js';
import { RequestStatusHistory } from '../requestStatusHistory/requestStatusHistory.model.js';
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
  RecordCollectionInput,
  SchedulePickupInput,
} from './operatorCollectionRequest.validation.js';

export interface OperatorDashboardStats {
  totalAssigned: number;
  approved: number;
  scheduled: number;
  collected: number;
  awaitingPayment: number;
  completed: number;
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
    recyclableWeight: number | null;
    nonRecyclableWeight: number | null;
    processingStatus: string;
    processingNotes: string | null;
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
      recyclableWeight: item.recyclableWeight,
      nonRecyclableWeight: item.nonRecyclableWeight,
      processingStatus: item.processingStatus,
      processingNotes: item.processingNotes,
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

export const getOperatorDashboardStats = async (
  operatorId: string,
): Promise<OperatorDashboardStats> => {
  const operatorObjectId = parseObjectId(operatorId, 'operator ID');

  const grouped = await CollectionRequest.aggregate<{
    _id: string;
    count: number;
  }>([
    { $match: { assignedOperatorId: operatorObjectId } },
    { $group: { _id: '$requestStatus', count: { $sum: 1 } } },
  ]);

  const counts = new Map(grouped.map((g) => [g._id, g.count]));
  const totalAssigned = grouped.reduce((sum, g) => sum + g.count, 0);

  return {
    totalAssigned,
    approved: counts.get('APPROVED') ?? 0,
    scheduled: counts.get('SCHEDULED') ?? 0,
    collected: counts.get('COLLECTED') ?? 0,
    awaitingPayment: counts.get('AWAITING_PAYMENT') ?? 0,
    completed: counts.get('COMPLETED') ?? 0,
  };
};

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

  const submittedMap = new Map(
    payload.wasteItems.map((i) => [i.categoryId, i.actualWeight]),
  );

  let actualTotalWeight = 0;
  let finalTotalFee = 0;

  const updatedWasteItems = existing.wasteItems.map((snapshot) => {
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
    const finalItemFee = Number((actualWeight * snapshot.pricePerKg).toFixed(2));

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
      recyclableWeight: snapshot.recyclableWeight,
      nonRecyclableWeight: snapshot.nonRecyclableWeight,
      processingStatus: snapshot.processingStatus,
      processingNotes: snapshot.processingNotes,
    };
  });

  const now = new Date();
  const updated = await CollectionRequest.findOneAndUpdate(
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
        requestStatus: 'AWAITING_PAYMENT',
      },
    },
    { new: true },
  );

  if (!updated) {
    await cleanupProofOnFailure();
    throw new AppError(
      409,
      'Collection has already been recorded or request status changed',
    );
  }

  await RequestStatusHistory.create({
    requestId: updated._id,
    status: 'AWAITING_PAYMENT',
    changedBy: operatorObjectId,
    changedByRole: 'OPERATOR',
    note: `Waste collected (${actualTotalWeight} kg). Final fee: ৳${finalTotalFee.toFixed(2)}. Awaiting customer payment.`,
  });

  await createNotificationSafe({
    userId: updated.customerId,
    title: 'Waste Collected — Payment Pending',
    message: `Your waste for request ${updated.requestNumber} has been collected (${actualTotalWeight} kg). Final fee is ৳${finalTotalFee.toFixed(2)}. Please complete payment.`,
    type: 'PAYMENT',
    relatedRequestId: updated._id as mongoose.Types.ObjectId,
  });

  return getOperatorRequestById(operatorId, String(updated._id));
};
