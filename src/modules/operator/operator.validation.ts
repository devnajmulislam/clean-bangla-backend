import { z } from 'zod';

export const createOperatorSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(100, 'Name must not exceed 100 characters'),
    email: z
      .string()
      .trim()
      .email('Please provide a valid email address')
      .transform((val) => val.toLowerCase()),
    phone: z
      .string()
      .trim()
      .min(6, 'Phone number must be at least 6 characters')
      .max(20, 'Phone number must not exceed 20 characters')
      .regex(/^[+\d\s()-]+$/, 'Phone number contains invalid characters')
      .optional(),
  })
  .strict();

export const updateOperatorSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(100, 'Name must not exceed 100 characters')
      .optional(),
    phone: z
      .string()
      .trim()
      .min(6, 'Phone number must be at least 6 characters')
      .max(20, 'Phone number must not exceed 20 characters')
      .regex(/^[+\d\s()-]+$/, 'Phone number contains invalid characters')
      .optional(),
  })
  .strict()
  .refine(
    (data) => data.name !== undefined || data.phone !== undefined,
    { message: 'At least one of name or phone must be provided' },
  );

export const updateOperatorStatusSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

export const listOperatorsQuerySchema = z.object({
  search: z.string().trim().optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export type ListOperatorsQuery = z.infer<typeof listOperatorsQuerySchema>;
export type CreateOperatorInput = z.infer<typeof createOperatorSchema>;
export type UpdateOperatorInput = z.infer<typeof updateOperatorSchema>;
export type UpdateOperatorStatusInput = z.infer<typeof updateOperatorStatusSchema>;
