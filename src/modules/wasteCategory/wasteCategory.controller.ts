import type { Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import { uploadImageBuffer } from '../../utils/cloudinary.js';
import sendResponse from '../../utils/sendResponse.js';
import * as wasteCategoryService from './wasteCategory.service.js';
import {
  createWasteCategorySchema,
  listWasteCategoriesQuerySchema,
  updateWasteCategorySchema,
  updateWasteCategoryStatusSchema,
} from './wasteCategory.validation.js';

function getParamId(req: Request): string {
  const raw = req.params.id;
  if (typeof raw !== 'string' || !raw) {
    throw new AppError(400, 'Waste category ID is required');
  }
  return raw;
}

export const uploadCategoryImage = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.file) {
      throw new AppError(400, 'Image file is required');
    }

    const uploaded = await uploadImageBuffer(
      req.file.buffer,
      'clean-bangla/categories',
    );

    sendResponse(res, {
      statusCode: 201,
      success: true,
      message: 'Category image uploaded successfully',
      data: uploaded,
    });
  },
);

export const createCategory = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = createWasteCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid waste category data',
      );
    }

    const created = await wasteCategoryService.createCategory(parsed.data);

    sendResponse(res, {
      statusCode: 201,
      success: true,
      message: 'Waste category created successfully',
      data: created,
    });
  },
);

export const listAdminCategories = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = listWasteCategoriesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await wasteCategoryService.listCategories(
      parsed.data,
      false,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Waste categories retrieved successfully',
      meta: result.meta,
      data: result.data,
    });
  },
);

export const listPublicCategories = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = listWasteCategoriesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await wasteCategoryService.listCategories(parsed.data, true);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Active waste categories retrieved successfully',
      meta: result.meta,
      data: result.data,
    });
  },
);

export const getAdminCategoryById = catchAsync(
  async (req: Request, res: Response) => {
    const category = await wasteCategoryService.getCategoryById(
      getParamId(req),
      false,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Waste category retrieved successfully',
      data: category,
    });
  },
);

export const getPublicCategoryById = catchAsync(
  async (req: Request, res: Response) => {
    const category = await wasteCategoryService.getCategoryById(
      getParamId(req),
      true,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Waste category retrieved successfully',
      data: category,
    });
  },
);

export const updateCategory = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = updateWasteCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid waste category update data',
      );
    }

    const updated = await wasteCategoryService.updateCategory(
      getParamId(req),
      parsed.data,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Waste category updated successfully',
      data: updated,
    });
  },
);

export const updateCategoryStatus = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = updateWasteCategoryStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid status payload',
      );
    }

    const updated = await wasteCategoryService.updateCategoryStatus(
      getParamId(req),
      parsed.data.isActive,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: `Waste category ${updated.isActive ? 'activated' : 'deactivated'} successfully`,
      data: updated,
    });
  },
);

export const deleteCategory = catchAsync(
  async (req: Request, res: Response) => {
    await wasteCategoryService.deleteCategory(getParamId(req));

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Waste category deleted successfully',
    });
  },
);
