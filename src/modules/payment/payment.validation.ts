import mongoose from 'mongoose';
import { z } from 'zod';
import { PAYMENT_RECORD_STATUSES } from './payment.model.js';

export const initiatePaymentSchema = z
  .object({
    requestId: z
      .string()
      .trim()
      .refine(
        (val) => mongoose.Types.ObjectId.isValid(val),
        'Invalid collection request ID',
      ),
  })
  .strict();

export const listMyPaymentsQuerySchema = z.object({
  status: z.enum(PAYMENT_RECORD_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export type InitiatePaymentInput = z.infer<typeof initiatePaymentSchema>;
export type ListMyPaymentsQuery = z.infer<typeof listMyPaymentsQuerySchema>;
