import mongoose from 'mongoose';
import { z } from 'zod';
import { REQUEST_STATUSES } from '../requestStatusHistory/requestStatusHistory.model.js';
import { PAYMENT_STATUSES } from './collectionRequest.model.js';

const objectIdString = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid ID format');

export const listOperatorRequestsQuerySchema = z.object({
  search: z.string().trim().optional(),
  requestStatus: z.enum(REQUEST_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  sortBy: z
    .enum(['createdAt', 'preferredPickupDate', 'estimatedTotalFee'])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const schedulePickupSchema = z
  .object({
    scheduledDate: z
      .string()
      .trim()
      .refine((val) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
        const parsed = new Date(`${val}T00:00:00.000Z`);
        if (Number.isNaN(parsed.getTime())) return false;
        const now = new Date();
        const todayUtc = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
        );
        return parsed.getTime() >= todayUtc.getTime();
      }, 'Scheduled date must be today or a valid future date (YYYY-MM-DD)'),
    scheduledTime: z
      .string()
      .trim()
      .min(2, 'Scheduled time is required')
      .max(60, 'Scheduled time is too long'),
    note: z
      .string()
      .trim()
      .max(300, 'Note must not exceed 300 characters')
      .optional(),
  })
  .strict();

const actualWeightItemSchema = z
  .object({
    categoryId: objectIdString,
    actualWeight: z
      .number({ error: 'Actual weight must be a number' })
      .min(0, 'Actual weight cannot be negative')
      .max(10000, 'Actual weight per category cannot exceed 10000 kg'),
  })
  .strict();

export const recordCollectionSchema = z
  .object({
    wasteItems: z
      .array(actualWeightItemSchema)
      .min(1, 'Actual weights for all waste categories are required')
      .refine((items) => {
        const ids = items.map((i) => i.categoryId);
        return new Set(ids).size === ids.length;
      }, 'Duplicate waste categories are not allowed'),
    collectionNotes: z
      .string()
      .trim()
      .max(500, 'Collection notes must not exceed 500 characters')
      .optional(),
    collectionProofImage: z
      .string()
      .trim()
      .url('Collection proof image must be a valid URL')
      .refine(
        (val) => val.startsWith('https://') || val.startsWith('http://'),
        'Collection proof image URL must use http or https',
      )
      .optional(),
    collectionProofPublicId: z.string().trim().min(1).optional(),
  })
  .strict();

const processItemSchema = z
  .object({
    categoryId: objectIdString,
    recyclableWeight: z
      .number({ error: 'Recyclable weight must be a number' })
      .min(0, 'Recyclable weight cannot be negative')
      .max(10000, 'Recyclable weight is too large'),
    nonRecyclableWeight: z
      .number({ error: 'Non-recyclable weight must be a number' })
      .min(0, 'Non-recyclable weight cannot be negative')
      .max(10000, 'Non-recyclable weight is too large'),
    recyclingCenter: z
      .string()
      .trim()
      .max(150, 'Recycling center name must not exceed 150 characters')
      .optional(),
    processingNotes: z
      .string()
      .trim()
      .max(500, 'Processing notes must not exceed 500 characters')
      .optional(),
  })
  .strict();

export const processRecyclingSchema = z
  .object({
    wasteItems: z
      .array(processItemSchema)
      .min(1, 'At least one waste category must be provided for processing')
      .refine((items) => {
        const ids = items.map((i) => i.categoryId);
        return new Set(ids).size === ids.length;
      }, 'Duplicate waste categories are not allowed'),
  })
  .strict();

export type ListOperatorRequestsQuery = z.infer<
  typeof listOperatorRequestsQuerySchema
>;
export type SchedulePickupInput = z.infer<typeof schedulePickupSchema>;
export type RecordCollectionInput = z.infer<typeof recordCollectionSchema>;
export type ProcessRecyclingInput = z.infer<typeof processRecyclingSchema>;
