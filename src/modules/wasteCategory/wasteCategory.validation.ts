import { z } from 'zod';

const imageUrlSchema = z
  .string()
  .trim()
  .url('Category image must be a valid URL')
  .refine(
    (val) => val.startsWith('https://') || val.startsWith('http://'),
    'Category image URL must use http or https',
  );

export const createWasteCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Category name must be at least 2 characters')
      .max(80, 'Category name must not exceed 80 characters'),
    description: z
      .string()
      .trim()
      .min(5, 'Description must be at least 5 characters')
      .max(500, 'Description must not exceed 500 characters'),
    image: imageUrlSchema,
    imagePublicId: z.string().trim().min(1).optional(),
    acceptedWaste: z
      .array(z.string().trim().min(1, 'Accepted waste item cannot be empty'))
      .min(1, 'At least one accepted waste item is required')
      .max(30, 'Too many accepted waste items'),
    pricePerKg: z
      .number({ error: 'Price per kg must be a valid number' })
      .positive('Price per kg must be greater than 0')
      .max(100000, 'Price per kg is too large'),
  })
  .strict();

export const updateWasteCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Category name must be at least 2 characters')
      .max(80, 'Category name must not exceed 80 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .min(5, 'Description must be at least 5 characters')
      .max(500, 'Description must not exceed 500 characters')
      .optional(),
    image: imageUrlSchema.optional(),
    imagePublicId: z.string().trim().min(1).optional(),
    acceptedWaste: z
      .array(z.string().trim().min(1, 'Accepted waste item cannot be empty'))
      .min(1, 'At least one accepted waste item is required')
      .max(30, 'Too many accepted waste items')
      .optional(),
    pricePerKg: z
      .number({ error: 'Price per kg must be a valid number' })
      .positive('Price per kg must be greater than 0')
      .max(100000, 'Price per kg is too large')
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const updateWasteCategoryStatusSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

export const listWasteCategoriesQuerySchema = z.object({
  search: z.string().trim().optional(),
  isActive: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  sortBy: z.enum(['name', 'pricePerKg', 'createdAt']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export type CreateWasteCategoryInput = z.infer<
  typeof createWasteCategorySchema
>;
export type UpdateWasteCategoryInput = z.infer<
  typeof updateWasteCategorySchema
>;
export type ListWasteCategoriesQuery = z.infer<
  typeof listWasteCategoriesQuerySchema
>;
