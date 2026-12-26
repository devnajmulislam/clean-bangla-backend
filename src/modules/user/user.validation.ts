import { z } from 'zod';

export const updateMyProfileSchema = z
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

export type UpdateMyProfileInput = z.infer<typeof updateMyProfileSchema>;
