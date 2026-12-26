import { z } from 'zod';

export const createServiceAreaSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Area name must be at least 2 characters')
      .max(100, 'Area name must not exceed 100 characters'),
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
    description: z
      .string()
      .trim()
      .max(500, 'Description must not exceed 500 characters')
      .optional(),
  })
  .strict();

export const updateServiceAreaSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Area name must be at least 2 characters')
      .max(100, 'Area name must not exceed 100 characters')
      .optional(),
    city: z
      .string()
      .trim()
      .min(2, 'City must be at least 2 characters')
      .max(80, 'City must not exceed 80 characters')
      .optional(),
    district: z
      .string()
      .trim()
      .min(2, 'District must be at least 2 characters')
      .max(80, 'District must not exceed 80 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(500, 'Description must not exceed 500 characters')
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const updateServiceAreaStatusSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

export const listServiceAreasQuerySchema = z.object({
  search: z.string().trim().optional(),
  city: z.string().trim().optional(),
  district: z.string().trim().optional(),
  isActive: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  sortBy: z.enum(['name', 'city', 'district', 'createdAt']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export type CreateServiceAreaInput = z.infer<typeof createServiceAreaSchema>;
export type UpdateServiceAreaInput = z.infer<typeof updateServiceAreaSchema>;
export type ListServiceAreasQuery = z.infer<typeof listServiceAreasQuerySchema>;
