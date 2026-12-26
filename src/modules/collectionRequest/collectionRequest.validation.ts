import mongoose from 'mongoose';
import { z } from 'zod';
import { REQUEST_STATUSES } from '../requestStatusHistory/requestStatusHistory.model.js';
import { PAYMENT_STATUSES } from './collectionRequest.model.js';

const objectIdString = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid ID format');

const wasteItemInputSchema = z
  .object({
    categoryId: objectIdString,
    estimatedWeight: z
      .number({ error: 'Estimated weight must be a number' })
      .positive('Estimated weight must be greater than 0')
      .max(5000, 'Estimated weight per category cannot exceed 5000 kg'),
  })
  .strict();

export const createCollectionRequestSchema = z
  .object({
    wasteItems: z
      .array(wasteItemInputSchema)
      .min(1, 'Please select at least one waste category')
      .max(20, 'Too many waste categories in a single request')
      .refine((items) => {
        const ids = items.map((i) => i.categoryId);
        return new Set(ids).size === ids.length;
      }, 'Duplicate waste categories are not allowed in the same request'),
    pickupAddress: z
      .object({
        addressDetails: z
          .string()
          .trim()
          .min(5, 'Address details must be at least 5 characters')
          .max(300, 'Address details must not exceed 300 characters'),
        city: z
          .string()
          .trim()
          .min(2, 'City must be at least 2 characters')
          .max(80, 'City must not exceed 80 characters'),
        district: z
          .string()
          .trim()
          .min(2, 'District must be at least 2 characters')
          .max(80, 'District must not exceed 80 characters'),
        serviceAreaId: objectIdString,
      })
      .strict(),
    preferredPickupDate: z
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
      }, 'Preferred pickup date must be today or a valid future date (YYYY-MM-DD)'),
    preferredPickupTime: z
      .string()
      .trim()
      .min(2, 'Preferred pickup time is required')
      .max(60, 'Preferred pickup time is too long'),
    specialInstructions: z
      .string()
      .trim()
      .max(500, 'Special instructions must not exceed 500 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(500, 'Description must not exceed 500 characters')
      .optional(),
    wasteImage: z
      .string()
      .trim()
      .url('Waste image must be a valid URL')
      .refine(
        (val) => val.startsWith('https://') || val.startsWith('http://'),
        'Waste image URL must use http or https',
      )
      .optional(),
    wasteImagePublicId: z.string().trim().min(1).optional(),
  })
  .strict();

export const listMyRequestsQuerySchema = z.object({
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

export const cancelRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(300, 'Cancellation reason must not exceed 300 characters')
      .optional(),
  })
  .strict();

export type CreateCollectionRequestInput = z.infer<
  typeof createCollectionRequestSchema
>;
export type ListMyRequestsQuery = z.infer<typeof listMyRequestsQuerySchema>;
