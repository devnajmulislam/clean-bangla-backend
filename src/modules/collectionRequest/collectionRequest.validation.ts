import mongoose from 'mongoose';
import { z } from 'zod';
import AppError from '../../errors/AppError.js';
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
      .finite('Estimated weight must be a finite number')
      .min(0.01, 'Estimated weight must be at least 0.01 kg')
      .max(5000, 'Estimated weight per category cannot exceed 5000 kg')
      .refine(
        (val) => Math.abs(Math.round(val * 100) - val * 100) < 1e-6,
        'Estimated weight can have at most 2 decimal places',
      ),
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
      .max(1000, 'Waste image URL must not exceed 1000 characters')
      .url('Waste image must be a valid URL')
      .refine(
        (val) => val.startsWith('https://') || val.startsWith('http://'),
        'Waste image URL must use http or https',
      )
      .optional(),
    wasteImagePublicId: z
      .string()
      .trim()
      .min(1, 'Waste image public ID cannot be empty')
      .max(300, 'Waste image public ID must not exceed 300 characters')
      .refine(
        (val) => /^[a-zA-Z0-9/_-]+$/.test(val) && !val.includes('..'),
        'Invalid waste image public ID format',
      )
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.wasteImagePublicId && !data.wasteImage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['wasteImagePublicId'],
        message:
          'Waste image public ID cannot be provided without a waste image URL',
      });
    }
  });

const IDEMPOTENCY_KEY_REGEX = /^[a-zA-Z0-9._:-]{8,128}$/;

export function parseIdempotencyKeyHeader(
  rawHeader: unknown,
): string | undefined {
  if (rawHeader === undefined || rawHeader === null) {
    return undefined;
  }
  if (typeof rawHeader !== 'string') {
    throw new AppError(400, 'Invalid Idempotency-Key header');
  }
  const trimmed = rawHeader.trim();
  if (!trimmed) {
    return undefined;
  }
  if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
    throw new AppError(
      400,
      'Idempotency-Key must be 8-128 characters using letters, numbers, dots, underscores, colons, or hyphens',
    );
  }
  return trimmed;
}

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
