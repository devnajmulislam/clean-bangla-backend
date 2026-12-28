import mongoose from 'mongoose';
import AppError from '../../errors/AppError.js';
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
import type { ListAdminRequestsQuery } from './adminCollectionRequest.validation.js';

export interface SafeUserSummary {
  id: string;
  name: string;
  email: string;
  phone: string | null;
}

export interface AdminCollectionRequestDTO {
  id: string;
  requestNumber: string;
  customerId: string;
  customer: SafeUserSummary | null;
  assignedOperatorId: string | null;
  assignedOperator: SafeUserSummary | null;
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

export interface AdminCollectionRequestDetailsDTO
  extends AdminCollectionRequestDTO {
  statusHistory: RequestStatusHistoryDTO[];
}

const REASSIGNABLE_STATUSES = new Set(['APPROVED', 'SCHEDULED']);

function parseObjectId(id: string, label = 'ID'): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(id);
}

function getDb() {
  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(500, 'Database connection is not ready');
  }
  return db;
}

async function fetchUserSummaries(
  ids: mongoose.Types.ObjectId[],
): Promise<Map<string, SafeUserSummary>> {
  const map = new Map<string, SafeUserSummary>();
  if (ids.length === 0) return map;

  const uniqueIds = Array.from(
    new Map(ids.map((id) => [String(id), id])).values(),
  );

  const docs = await getDb()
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

export interface AdminScopeOptions {
  isDemoOnly?: boolean;
}

async function verifyActiveOperator(
  operatorId: string,
  options: AdminScopeOptions = {},
) {
  const operatorObjectId = parseObjectId(operatorId, 'operator ID');
  const opDoc = await getDb()
    .collection('users')
    .findOne(
      { _id: operatorObjectId },
      {
        projection: {
          _id: 1,
          name: 1,
          email: 1,
          phone: 1,
          role: 1,
          isActive: 1,
          isDemo: 1,
        },
      },
    );

  if (!opDoc) {
    throw new AppError(404, 'Operator not found');
  }
  if (opDoc.role !== 'OPERATOR') {
    throw new AppError(
      400,
      'Selected user does not have the OPERATOR role',
    );
  }
  if (opDoc.isActive === false) {
    throw new AppError(400, 'Cannot assign an inactive operator');
  }
  if (options.isDemoOnly && opDoc.isDemo !== true) {
    throw new AppError(
      403,
      'Demo accounts can only assign dedicated demo operators',
    );
  }

  return {
    objectId: operatorObjectId,
    name: typeof opDoc.name === 'string' ? opDoc.name : 'Operator',
  };
}

function toAdminDTO(
  doc: ICollectionRequest,
  userMap: Map<string, SafeUserSummary>,
): AdminCollectionRequestDTO {
  const customerId = String(doc.customerId);
  const operatorId = doc.assignedOperatorId
    ? String(doc.assignedOperatorId)
    : null;

  return {
    id: String(doc._id),
    requestNumber: doc.requestNumber,
    customerId,
    customer: userMap.get(customerId) ?? null,
    assignedOperatorId: operatorId,
    assignedOperator: operatorId ? (userMap.get(operatorId) ?? null) : null,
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
    rejectionReason: doc.rejectionReason,
    requestStatus: doc.requestStatus,
    paymentStatus: doc.paymentStatus,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export interface ListAdminRequestsDeps {
  findCustomerIdsByName: (
    nameRegex: RegExp,
    options: AdminScopeOptions,
  ) => Promise<mongoose.Types.ObjectId[]>;
  findRequests: (
    filter: Record<string, unknown>,
    sortBy: ListAdminRequestsQuery['sortBy'],
    sortDirection: 1 | -1,
    skip: number,
    limit: number,
  ) => Promise<ICollectionRequest[]>;
  countDocuments: (filter: Record<string, unknown>) => Promise<number>;
  fetchUserSummaries: (
    ids: mongoose.Types.ObjectId[],
  ) => Promise<Map<string, SafeUserSummary>>;
}

const defaultListAdminRequestsDeps: ListAdminRequestsDeps = {
  async findCustomerIdsByName(nameRegex, options) {
    const userFilter: Record<string, unknown> = { name: nameRegex };
    if (options.isDemoOnly) {
      userFilter.isDemo = true;
    }
    const matchedUsers = await getDb()
      .collection('users')
      .find(userFilter, { projection: { _id: 1 } })
      .toArray();
    return matchedUsers.map((doc) => doc._id as mongoose.Types.ObjectId);
  },
  async findRequests(filter, sortBy, sortDirection, skip, limit) {
    return CollectionRequest.find(filter)
      .sort({ [sortBy]: sortDirection })
      .skip(skip)
      .limit(limit);
  },
  async countDocuments(filter) {
    return CollectionRequest.countDocuments(filter);
  },
  fetchUserSummaries,
};

export async function listAdminRequestsWithDeps(
  query: ListAdminRequestsQuery,
  options: AdminScopeOptions = {},
  deps: ListAdminRequestsDeps = defaultListAdminRequestsDeps,
) {
  const scopeFilter: Record<string, unknown> = options.isDemoOnly
    ? { isDemo: true }
    : {};
  const filter: Record<string, unknown> = { ...scopeFilter };

  if (query.requestStatus) filter.requestStatus = query.requestStatus;
  if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
  if (query.customerId) {
    filter.customerId = parseObjectId(query.customerId, 'customer ID');
  }
  if (query.assignedOperatorId) {
    filter.assignedOperatorId = parseObjectId(
      query.assignedOperatorId,
      'operator ID',
    );
  }
  const trimmedSearch = query.search?.trim();
  if (trimmedSearch) {
    const escapedSearch = trimmedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const searchRegex = new RegExp(escapedSearch, 'i');
    const matchedCustomerIds = await deps.findCustomerIdsByName(
      searchRegex,
      options,
    );
    const searchConditions: Array<Record<string, unknown>> = [
      { requestNumber: searchRegex },
    ];
    if (matchedCustomerIds.length > 0) {
      searchConditions.push({ customerId: { $in: matchedCustomerIds } });
    }
    filter.$or = searchConditions;
  }
  if (query.startDate || query.endDate) {
    const dateFilter: Record<string, Date> = {};
    if (query.startDate) dateFilter.$gte = new Date(query.startDate);
    if (query.endDate) dateFilter.$lte = new Date(query.endDate);
    filter.createdAt = dateFilter;
  }

  const skip = (query.page - 1) * query.limit;
  const sortDirection: 1 | -1 = query.sortOrder === 'asc' ? 1 : -1;

  const [docs, total, totalAll, requestedCount, approvedCount, completedCount] =
    await Promise.all([
      deps.findRequests(
        filter,
        query.sortBy,
        sortDirection,
        skip,
        query.limit,
      ),
      deps.countDocuments(filter),
      deps.countDocuments(scopeFilter),
      deps.countDocuments({
        ...scopeFilter,
        requestStatus: 'REQUESTED',
      }),
      deps.countDocuments({
        ...scopeFilter,
        requestStatus: 'APPROVED',
      }),
      deps.countDocuments({
        ...scopeFilter,
        requestStatus: 'COMPLETED',
      }),
    ]);

  const userIds: mongoose.Types.ObjectId[] = [];
  for (const doc of docs) {
    userIds.push(doc.customerId);
    if (doc.assignedOperatorId) userIds.push(doc.assignedOperatorId);
  }
  const userMap = await deps.fetchUserSummaries(userIds);

  return {
    data: docs.map((d) => toAdminDTO(d, userMap)),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
    stats: {
      totalRequests: totalAll,
      requestedCount,
      approvedCount,
      completedCount,
    },
  };
}

export const listAdminRequests = async (
  query: ListAdminRequestsQuery,
  options: AdminScopeOptions = {},
) => listAdminRequestsWithDeps(query, options, defaultListAdminRequestsDeps);

export const getAdminRequestById = async (
  requestId: string,
  options: AdminScopeOptions = {},
): Promise<AdminCollectionRequestDetailsDTO> => {
  const objectId = parseObjectId(requestId, 'request ID');
  const doc = await CollectionRequest.findById(objectId);
  if (!doc) {
    throw new AppError(404, 'Collection request not found');
  }
  if (options.isDemoOnly && doc.isDemo !== true) {
    throw new AppError(
      403,
      'Demo accounts can only view dedicated demo collection requests',
    );
  }

  const userIds = [doc.customerId];
  if (doc.assignedOperatorId) userIds.push(doc.assignedOperatorId);
  const [userMap, statusHistory] = await Promise.all([
    fetchUserSummaries(userIds),
    getHistoryByRequestId(doc._id as mongoose.Types.ObjectId),
  ]);

  return {
    ...toAdminDTO(doc, userMap),
    statusHistory,
  };
};

export const approveRequest = async (
  adminId: string,
  requestId: string,
  note?: string,
  options: AdminScopeOptions = {},
): Promise<AdminCollectionRequestDetailsDTO> => {
  const adminObjectId = parseObjectId(adminId, 'admin ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const updated = await CollectionRequest.findOneAndUpdate(
    {
      _id: requestObjectId,
      requestStatus: 'REQUESTED',
      ...(options.isDemoOnly ? { isDemo: true } : {}),
    },
    { $set: { requestStatus: 'APPROVED' } },
    { new: true },
  );

  if (!updated) {
    const exists = await CollectionRequest.findById(requestObjectId, {
      requestStatus: 1,
      isDemo: 1,
    });
    if (!exists) {
      throw new AppError(404, 'Collection request not found');
    }
    if (options.isDemoOnly && exists.isDemo !== true) {
      throw new AppError(
        403,
        'Demo accounts can only manage dedicated demo collection requests',
      );
    }
    throw new AppError(
      400,
      `Cannot approve request with status ${exists.requestStatus}. Only REQUESTED requests can be approved.`,
    );
  }

  await RequestStatusHistory.create({
    requestId: updated._id,
    status: 'APPROVED',
    changedBy: adminObjectId,
    changedByRole: 'ADMIN',
    note: note || 'Request approved by administrator',
  });

  await createNotificationSafe({
    userId: updated.customerId,
    title: 'Pickup Request Approved',
    message: `Your pickup request ${updated.requestNumber} has been approved.`,
    type: 'REQUEST_APPROVED',
    relatedRequestId: updated._id as mongoose.Types.ObjectId,
  });

  return getAdminRequestById(String(updated._id), options);
};

export const rejectRequest = async (
  adminId: string,
  requestId: string,
  rejectionReason: string,
  options: AdminScopeOptions = {},
): Promise<AdminCollectionRequestDetailsDTO> => {
  const adminObjectId = parseObjectId(adminId, 'admin ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const updated = await CollectionRequest.findOneAndUpdate(
    {
      _id: requestObjectId,
      requestStatus: 'REQUESTED',
      ...(options.isDemoOnly ? { isDemo: true } : {}),
    },
    { $set: { requestStatus: 'REJECTED', rejectionReason } },
    { new: true },
  );

  if (!updated) {
    const exists = await CollectionRequest.findById(requestObjectId, {
      requestStatus: 1,
      isDemo: 1,
    });
    if (!exists) {
      throw new AppError(404, 'Collection request not found');
    }
    if (options.isDemoOnly && exists.isDemo !== true) {
      throw new AppError(
        403,
        'Demo accounts can only manage dedicated demo collection requests',
      );
    }
    throw new AppError(
      400,
      `Cannot reject request with status ${exists.requestStatus}. Only REQUESTED requests can be rejected.`,
    );
  }

  await RequestStatusHistory.create({
    requestId: updated._id,
    status: 'REJECTED',
    changedBy: adminObjectId,
    changedByRole: 'ADMIN',
    note: rejectionReason,
  });

  await createNotificationSafe({
    userId: updated.customerId,
    title: 'Pickup Request Rejected',
    message: `Your pickup request ${updated.requestNumber} was rejected: ${rejectionReason}`,
    type: 'REQUEST_REJECTED',
    relatedRequestId: updated._id as mongoose.Types.ObjectId,
  });

  return getAdminRequestById(String(updated._id), options);
};

export const assignOperator = async (
  adminId: string,
  requestId: string,
  operatorId: string,
  options: AdminScopeOptions = {},
): Promise<AdminCollectionRequestDetailsDTO> => {
  const adminObjectId = parseObjectId(adminId, 'admin ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const operator = await verifyActiveOperator(operatorId, options);

  const updated = await CollectionRequest.findOneAndUpdate(
    {
      _id: requestObjectId,
      requestStatus: 'APPROVED',
      ...(options.isDemoOnly ? { isDemo: true } : {}),
    },
    { $set: { assignedOperatorId: operator.objectId } },
    { new: true },
  );

  if (!updated) {
    const exists = await CollectionRequest.findById(requestObjectId, {
      requestStatus: 1,
      isDemo: 1,
    });
    if (!exists) {
      throw new AppError(404, 'Collection request not found');
    }
    if (options.isDemoOnly && exists.isDemo !== true) {
      throw new AppError(
        403,
        'Demo accounts can only manage dedicated demo collection requests',
      );
    }
    throw new AppError(
      400,
      `Cannot assign operator when request status is ${exists.requestStatus}. Only APPROVED requests can be assigned.`,
    );
  }

  await RequestStatusHistory.create({
    requestId: updated._id,
    status: 'APPROVED',
    changedBy: adminObjectId,
    changedByRole: 'ADMIN',
    note: `Assigned to operator ${operator.name}`,
  });

  await Promise.all([
    createNotificationSafe({
      userId: operator.objectId,
      title: 'New Pickup Assigned',
      message: `You have been assigned to pickup request ${updated.requestNumber}.`,
      type: 'OPERATOR_ASSIGNED',
      relatedRequestId: updated._id as mongoose.Types.ObjectId,
    }),
    createNotificationSafe({
      userId: updated.customerId,
      title: 'Operator Assigned',
      message: `Operator ${operator.name} has been assigned to your pickup request ${updated.requestNumber}.`,
      type: 'OPERATOR_ASSIGNED',
      relatedRequestId: updated._id as mongoose.Types.ObjectId,
    }),
  ]);

  return getAdminRequestById(String(updated._id), options);
};

export const reassignOperator = async (
  adminId: string,
  requestId: string,
  operatorId: string,
  options: AdminScopeOptions = {},
): Promise<AdminCollectionRequestDetailsDTO> => {
  const adminObjectId = parseObjectId(adminId, 'admin ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const existing = await CollectionRequest.findById(requestObjectId);
  if (!existing) {
    throw new AppError(404, 'Collection request not found');
  }
  if (options.isDemoOnly && existing.isDemo !== true) {
    throw new AppError(
      403,
      'Demo accounts can only manage dedicated demo collection requests',
    );
  }

  if (!existing.assignedOperatorId) {
    throw new AppError(
      400,
      'Request does not have an assigned operator yet. Use assign instead.',
    );
  }

  if (!REASSIGNABLE_STATUSES.has(existing.requestStatus)) {
    throw new AppError(
      400,
      `Cannot reassign operator once collection has reached status ${existing.requestStatus}`,
    );
  }

  const newOperator = await verifyActiveOperator(operatorId, options);
  const previousOperatorId = existing.assignedOperatorId;

  if (String(previousOperatorId) === String(newOperator.objectId)) {
    throw new AppError(400, 'Request is already assigned to this operator');
  }

  existing.assignedOperatorId = newOperator.objectId;
  await existing.save();

  await RequestStatusHistory.create({
    requestId: existing._id,
    status: existing.requestStatus,
    changedBy: adminObjectId,
    changedByRole: 'ADMIN',
    note: `Reassigned to operator ${newOperator.name}`,
  });

  await Promise.all([
    createNotificationSafe({
      userId: previousOperatorId,
      title: 'Pickup Reassigned',
      message: `Pickup request ${existing.requestNumber} has been reassigned to another operator.`,
      type: 'OPERATOR_REASSIGNED',
      relatedRequestId: existing._id as mongoose.Types.ObjectId,
    }),
    createNotificationSafe({
      userId: newOperator.objectId,
      title: 'New Pickup Assigned',
      message: `You have been assigned to pickup request ${existing.requestNumber}.`,
      type: 'OPERATOR_REASSIGNED',
      relatedRequestId: existing._id as mongoose.Types.ObjectId,
    }),
    createNotificationSafe({
      userId: existing.customerId,
      title: 'Operator Updated',
      message: `Your pickup request ${existing.requestNumber} has been reassigned to operator ${newOperator.name}.`,
      type: 'OPERATOR_REASSIGNED',
      relatedRequestId: existing._id as mongoose.Types.ObjectId,
    }),
  ]);

  return getAdminRequestById(String(existing._id), options);
};
