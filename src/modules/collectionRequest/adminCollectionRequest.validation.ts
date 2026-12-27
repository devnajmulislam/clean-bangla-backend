import mongoose from 'mongoose';
import { z } from 'zod';
import { REQUEST_STATUSES } from '../requestStatusHistory/requestStatusHistory.model.js';
import { PAYMENT_STATUSES } from './collectionRequest.model.js';

const objectIdString = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid ID format');

const createOptionalDateField = (fieldName: 'startDate' | 'endDate') =>
  z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), `Invalid ${fieldName}`)
    .optional();

const hasValidDateRange = (data: {
  startDate?: string;
  endDate?: string;
}): boolean => {
  if (!data.startDate || !data.endDate) {
    return true;
  }
  return new Date(data.startDate) <= new Date(data.endDate);
};

const DATE_RANGE_ERROR = {
  message: 'startDate cannot be later than endDate',
  path: ['endDate'],
};

export const listAdminRequestsQuerySchema = z
  .object({
    search: z.string().trim().optional(),
    requestStatus: z.enum(REQUEST_STATUSES).optional(),
    paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
    customerId: objectIdString.optional(),
    assignedOperatorId: objectIdString.optional(),
    startDate: createOptionalDateField('startDate'),
    endDate: createOptionalDateField('endDate'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    sortBy: z
      .enum(['createdAt', 'preferredPickupDate', 'estimatedTotalFee'])
      .default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .refine(hasValidDateRange, DATE_RANGE_ERROR);

export const approveRequestSchema = z
  .object({
    note: z
      .string()
      .trim()
      .max(300, 'Approval note must not exceed 300 characters')
      .optional(),
  })
  .strict();

export const rejectRequestSchema = z
  .object({
    rejectionReason: z
      .string()
      .trim()
      .min(3, 'Rejection reason must be at least 3 characters')
      .max(500, 'Rejection reason must not exceed 500 characters'),
  })
  .strict();

export const assignOperatorSchema = z
  .object({
    operatorId: objectIdString,
  })
  .strict();

export type ListAdminRequestsQuery = z.infer<
  typeof listAdminRequestsQuerySchema
>;

export const adminAnalyticsQuerySchema = z
  .object({
    startDate: createOptionalDateField('startDate'),
    endDate: createOptionalDateField('endDate'),
  })
  .refine(hasValidDateRange, DATE_RANGE_ERROR);
