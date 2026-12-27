import mongoose from 'mongoose';
import AppError from '../../errors/AppError.js';
import { Payment } from '../payment/payment.model.js';
import { REQUEST_STATUSES } from '../requestStatusHistory/requestStatusHistory.model.js';
import { CollectionRequest } from './collectionRequest.model.js';

export interface AdminAnalyticsQuery {
  startDate?: string;
  endDate?: string;
  isDemoOnly?: boolean;
}

export interface AdminAnalyticsDTO {
  summary: {
    totalRequests: number;
    completedRequests: number;
    totalCustomers: number;
    activeOperators: number;
    totalVerifiedRevenue: number;
    totalCollectedWeight: number;
    totalRecyclableWeight: number;
    totalNonRecyclableWeight: number;
  };
  requestsByStatus: Array<{ status: string; count: number }>;
  monthlyRequestTrends: Array<{ month: string; count: number }>;
  monthlyRevenueTrends: Array<{ month: string; revenue: number; count: number }>;
  recyclingBreakdown: {
    recyclableWeight: number;
    nonRecyclableWeight: number;
  };
  wasteByCategory: Array<{
    categoryName: string;
    collectedWeight: number;
    recyclableWeight: number;
    nonRecyclableWeight: number;
    itemCount: number;
  }>;
  areaWiseStats: Array<{
    areaName: string;
    totalRequests: number;
    completedRequests: number;
    cancelledOrRejected: number;
    totalCollectedWeight: number;
  }>;
  recyclingCenterPerformance: Array<{
    centerName: string;
    processedRecords: number;
    requestCount: number;
    totalRecyclableWeight: number;
    totalNonRecyclableWeight: number;
    totalProcessedWeight: number;
  }>;
}

export interface CustomerAnalyticsDTO {
  totalRequests: number;
  pendingRequests: number;
  scheduledPickups: number;
  completedRequests: number;
  pendingPaymentCount: number;
  totalAmountPaid: number;
  totalCollectedWeight: number;
  requestsByStatus: Array<{ status: string; count: number }>;
}

function roundWeight(val: number): number {
  return Math.round(val * 100) / 100;
}

function buildDateFilter(
  startDate?: string,
  endDate?: string,
): Record<string, Date> | null {
  if (!startDate && !endDate) return null;
  const range: Record<string, Date> = {};
  if (startDate) {
    range.$gte = new Date(startDate);
  }
  if (endDate) {
    const end = new Date(endDate);
    // Include full end day if date-only string
    if (!endDate.includes('T')) {
      end.setUTCHours(23, 59, 59, 999);
    }
    range.$lte = end;
  }
  return range;
}

export const getAdminAnalytics = async (
  query: AdminAnalyticsQuery,
): Promise<AdminAnalyticsDTO> => {
  const dateRange = buildDateFilter(query.startDate, query.endDate);
  const demoFilter = query.isDemoOnly ? { isDemo: true } : {};
  const requestMatch: Record<string, unknown> = {
    ...demoFilter,
    ...(dateRange ? { createdAt: dateRange } : {}),
  };
  const paymentMatch: Record<string, unknown> = {
    status: 'PAID',
    ...demoFilter,
    ...(dateRange ? { createdAt: dateRange } : {}),
  };

  const [
    statusAgg,
    weightAgg,
    monthlyReqAgg,
    paymentAgg,
    monthlyRevAgg,
    userCounts,
    categoryAgg,
    areaAgg,
    centerAgg,
  ] = await Promise.all([
    CollectionRequest.aggregate<{ _id: string; count: number }>([
      { $match: requestMatch },
      { $group: { _id: '$requestStatus', count: { $sum: 1 } } },
    ]),
    CollectionRequest.aggregate<{
      _id: null;
      totalCollectedWeight: number;
      totalRecyclableWeight: number;
      totalNonRecyclableWeight: number;
    }>([
      { $match: requestMatch },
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
    ]),
    CollectionRequest.aggregate<{ _id: string; count: number }>([
      { $match: requestMatch },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $limit: 12 },
    ]),
    Payment.aggregate<{ _id: null; totalRevenue: number }>([
      { $match: paymentMatch },
      { $group: { _id: null, totalRevenue: { $sum: '$amount' } } },
    ]),
    Payment.aggregate<{ _id: string; revenue: number; count: number }>([
      { $match: paymentMatch },
      {
        $group: {
          _id: {
            $dateToString: {
              format: '%Y-%m',
              date: { $ifNull: ['$paidAt', '$createdAt'] },
            },
          },
          revenue: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $limit: 12 },
    ]),
    (async () => {
      const db = mongoose.connection.db;
      if (!db) return { totalCustomers: 0, activeOperators: 0 };
      const usersCol = db.collection('users');
      const [totalCustomers, activeOperators] = await Promise.all([
        usersCol.countDocuments({ role: 'CUSTOMER', ...demoFilter }),
        usersCol.countDocuments({
          role: 'OPERATOR',
          isActive: true,
          ...demoFilter,
        }),
      ]);
      return { totalCustomers, activeOperators };
    })(),
    CollectionRequest.aggregate<{
      _id: string;
      categoryName: string;
      collectedWeight: number;
      recyclableWeight: number;
      nonRecyclableWeight: number;
      itemCount: number;
    }>([
      {
        $match: {
          ...requestMatch,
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
      { $sort: { collectedWeight: -1 } },
    ]),
    CollectionRequest.aggregate<{
      _id: string;
      totalRequests: number;
      completedRequests: number;
      cancelledOrRejected: number;
      totalCollectedWeight: number;
    }>([
      { $match: requestMatch },
      {
        $group: {
          _id: {
            $ifNull: ['$pickupAddress.serviceAreaName', 'Unspecified Area'],
          },
          totalRequests: { $sum: 1 },
          completedRequests: {
            $sum: {
              $cond: [{ $eq: ['$requestStatus', 'COMPLETED'] }, 1, 0],
            },
          },
          cancelledOrRejected: {
            $sum: {
              $cond: [
                { $in: ['$requestStatus', ['CANCELLED', 'REJECTED']] },
                1,
                0,
              ],
            },
          },
          totalCollectedWeight: {
            $sum: {
              $cond: [
                {
                  $in: [
                    '$requestStatus',
                    ['COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED'],
                  ],
                },
                { $ifNull: ['$actualTotalWeight', 0] },
                0,
              ],
            },
          },
        },
      },
      { $sort: { totalRequests: -1 } },
    ]),
    CollectionRequest.aggregate<{
      _id: string;
      processedRecords: number;
      requestCount: number;
      totalRecyclableWeight: number;
      totalNonRecyclableWeight: number;
      totalProcessedWeight: number;
    }>([
      {
        $match: {
          ...requestMatch,
          requestStatus: { $in: ['PAID', 'COMPLETED'] },
        },
      },
      { $unwind: '$wasteItems' },
      { $match: { 'wasteItems.processingStatus': 'PROCESSED' } },
      {
        $project: {
          centerName: {
            $let: {
              vars: {
                trimmed: {
                  $trim: {
                    input: { $ifNull: ['$wasteItems.recyclingCenter', ''] },
                  },
                },
              },
              in: {
                $cond: [
                  { $gt: [{ $strLenCP: '$$trimmed' }, 0] },
                  '$$trimmed',
                  'Unspecified Center',
                ],
              },
            },
          },
          recyclableWeight: { $ifNull: ['$wasteItems.recyclableWeight', 0] },
          nonRecyclableWeight: {
            $ifNull: ['$wasteItems.nonRecyclableWeight', 0],
          },
        },
      },
      {
        $group: {
          _id: '$centerName',
          processedRecords: { $sum: 1 },
          requestIds: { $addToSet: '$_id' },
          totalRecyclableWeight: { $sum: '$recyclableWeight' },
          totalNonRecyclableWeight: { $sum: '$nonRecyclableWeight' },
        },
      },
      {
        $project: {
          processedRecords: 1,
          requestCount: { $size: '$requestIds' },
          totalRecyclableWeight: 1,
          totalNonRecyclableWeight: 1,
          totalProcessedWeight: {
            $add: ['$totalRecyclableWeight', '$totalNonRecyclableWeight'],
          },
        },
      },
      { $sort: { totalRecyclableWeight: -1 } },
    ]),
  ]);

  const statusMap = new Map(statusAgg.map((s) => [s._id, s.count]));
  const totalRequests = statusAgg.reduce((sum, s) => sum + s.count, 0);
  const completedRequests = statusMap.get('COMPLETED') ?? 0;

  const weightRow = weightAgg[0] ?? {
    totalCollectedWeight: 0,
    totalRecyclableWeight: 0,
    totalNonRecyclableWeight: 0,
  };

  const totalCollectedWeight = roundWeight(weightRow.totalCollectedWeight);
  const totalRecyclableWeight = roundWeight(weightRow.totalRecyclableWeight);
  const totalNonRecyclableWeight = roundWeight(
    weightRow.totalNonRecyclableWeight,
  );
  const totalVerifiedRevenue = roundWeight(paymentAgg[0]?.totalRevenue ?? 0);

  return {
    summary: {
      totalRequests,
      completedRequests,
      totalCustomers: userCounts.totalCustomers,
      activeOperators: userCounts.activeOperators,
      totalVerifiedRevenue,
      totalCollectedWeight,
      totalRecyclableWeight,
      totalNonRecyclableWeight,
    },
    requestsByStatus: REQUEST_STATUSES.map((status) => ({
      status,
      count: statusMap.get(status) ?? 0,
    })),
    monthlyRequestTrends: monthlyReqAgg.map((m) => ({
      month: m._id,
      count: m.count,
    })),
    monthlyRevenueTrends: monthlyRevAgg.map((m) => ({
      month: m._id,
      revenue: roundWeight(m.revenue),
      count: m.count,
    })),
    recyclingBreakdown: {
      recyclableWeight: totalRecyclableWeight,
      nonRecyclableWeight: totalNonRecyclableWeight,
    },
    wasteByCategory: categoryAgg.map((c) => ({
      categoryName: c.categoryName || 'Unknown Category',
      collectedWeight: roundWeight(c.collectedWeight),
      recyclableWeight: roundWeight(c.recyclableWeight),
      nonRecyclableWeight: roundWeight(c.nonRecyclableWeight),
      itemCount: c.itemCount,
    })),
    areaWiseStats: areaAgg.map((a) => ({
      areaName: a._id || 'Unspecified Area',
      totalRequests: a.totalRequests,
      completedRequests: a.completedRequests,
      cancelledOrRejected: a.cancelledOrRejected,
      totalCollectedWeight: roundWeight(a.totalCollectedWeight),
    })),
    recyclingCenterPerformance: centerAgg.map((rc) => ({
      centerName: rc._id || 'Unspecified Center',
      processedRecords: rc.processedRecords,
      requestCount: rc.requestCount,
      totalRecyclableWeight: roundWeight(rc.totalRecyclableWeight),
      totalNonRecyclableWeight: roundWeight(rc.totalNonRecyclableWeight),
      totalProcessedWeight: roundWeight(rc.totalProcessedWeight),
    })),
  };
};

export interface GetCustomerAnalyticsDeps {
  aggregateRequestStatuses: (
    customerObjectId: mongoose.Types.ObjectId,
  ) => Promise<Array<{ _id: string; count: number }>>;
  aggregateCollectedWeight: (
    customerObjectId: mongoose.Types.ObjectId,
  ) => Promise<number>;
  countPendingPayments: (
    customerObjectId: mongoose.Types.ObjectId,
  ) => Promise<number>;
  aggregatePaidAmount: (
    customerObjectId: mongoose.Types.ObjectId,
  ) => Promise<number>;
}

const defaultGetCustomerAnalyticsDeps: GetCustomerAnalyticsDeps = {
  aggregateRequestStatuses: (customerObjectId) =>
    CollectionRequest.aggregate<{ _id: string; count: number }>([
      { $match: { customerId: customerObjectId } },
      { $group: { _id: '$requestStatus', count: { $sum: 1 } } },
    ]),
  aggregateCollectedWeight: async (customerObjectId) => {
    const agg = await CollectionRequest.aggregate<{
      _id: null;
      totalCollectedWeight: number;
    }>([
      {
        $match: {
          customerId: customerObjectId,
          requestStatus: {
            $in: ['COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED'],
          },
        },
      },
      {
        $group: {
          _id: null,
          totalCollectedWeight: {
            $sum: { $ifNull: ['$actualTotalWeight', 0] },
          },
        },
      },
    ]);
    return agg[0]?.totalCollectedWeight ?? 0;
  },
  countPendingPayments: (customerObjectId) =>
    CollectionRequest.countDocuments({
      customerId: customerObjectId,
      requestStatus: 'AWAITING_PAYMENT',
      paymentStatus: { $in: ['UNPAID', 'FAILED'] },
    }),
  aggregatePaidAmount: async (customerObjectId) => {
    const agg = await Payment.aggregate<{
      _id: null;
      totalAmountPaid: number;
    }>([
      { $match: { customerId: customerObjectId, status: 'PAID' } },
      { $group: { _id: null, totalAmountPaid: { $sum: '$amount' } } },
    ]);
    return agg[0]?.totalAmountPaid ?? 0;
  },
};

export const getCustomerAnalyticsWithDeps = async (
  customerId: string,
  deps: Partial<GetCustomerAnalyticsDeps> = {},
): Promise<CustomerAnalyticsDTO> => {
  if (!mongoose.Types.ObjectId.isValid(customerId)) {
    throw new AppError(400, 'Invalid customer ID');
  }

  const resolved: GetCustomerAnalyticsDeps = {
    ...defaultGetCustomerAnalyticsDeps,
    ...deps,
  };
  const customerObjectId = new mongoose.Types.ObjectId(customerId);

  const [
    statusAgg,
    rawCollectedWeight,
    pendingPaymentCount,
    rawAmountPaid,
  ] = await Promise.all([
    resolved.aggregateRequestStatuses(customerObjectId),
    resolved.aggregateCollectedWeight(customerObjectId),
    resolved.countPendingPayments(customerObjectId),
    resolved.aggregatePaidAmount(customerObjectId),
  ]);

  const statusMap = new Map(statusAgg.map((s) => [s._id, s.count]));
  const totalRequests = statusAgg.reduce((sum, s) => sum + s.count, 0);
  const pendingRequests =
    (statusMap.get('REQUESTED') ?? 0) + (statusMap.get('APPROVED') ?? 0);
  const scheduledPickups = statusMap.get('SCHEDULED') ?? 0;

  return {
    totalRequests,
    pendingRequests,
    scheduledPickups,
    completedRequests: statusMap.get('COMPLETED') ?? 0,
    pendingPaymentCount,
    totalAmountPaid: roundWeight(rawAmountPaid),
    totalCollectedWeight: roundWeight(rawCollectedWeight),
    requestsByStatus: REQUEST_STATUSES.map((status) => ({
      status,
      count: statusMap.get(status) ?? 0,
    })),
  };
};

export const getCustomerAnalytics = async (
  customerId: string,
): Promise<CustomerAnalyticsDTO> => getCustomerAnalyticsWithDeps(customerId);
