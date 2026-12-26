import type { Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import sendResponse from '../../utils/sendResponse.js';
import * as serviceAreaService from './serviceArea.service.js';
import {
  createServiceAreaSchema,
  listServiceAreasQuerySchema,
  updateServiceAreaSchema,
  updateServiceAreaStatusSchema,
} from './serviceArea.validation.js';

function getParamId(req: Request): string {
  const raw = req.params.id;
  if (typeof raw !== 'string' || !raw) {
    throw new AppError(400, 'Service area ID is required');
  }
  return raw;
}

export const createArea = catchAsync(async (req: Request, res: Response) => {
  const parsed = createServiceAreaSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(
      400,
      parsed.error.issues[0]?.message ?? 'Invalid service area data',
    );
  }

  const created = await serviceAreaService.createArea(parsed.data);

  sendResponse(res, {
    statusCode: 201,
    success: true,
    message: 'Service area created successfully',
    data: created,
  });
});

export const listAdminAreas = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = listServiceAreasQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await serviceAreaService.listAreas(parsed.data, false);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Service areas retrieved successfully',
      meta: result.meta,
      data: result.data,
    });
  },
);

export const listPublicAreas = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = listServiceAreasQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await serviceAreaService.listAreas(parsed.data, true);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Active service areas retrieved successfully',
      meta: result.meta,
      data: result.data,
    });
  },
);

export const getAdminAreaById = catchAsync(
  async (req: Request, res: Response) => {
    const area = await serviceAreaService.getAreaById(getParamId(req), false);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Service area retrieved successfully',
      data: area,
    });
  },
);

export const getPublicAreaById = catchAsync(
  async (req: Request, res: Response) => {
    const area = await serviceAreaService.getAreaById(getParamId(req), true);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Service area retrieved successfully',
      data: area,
    });
  },
);

export const updateArea = catchAsync(async (req: Request, res: Response) => {
  const parsed = updateServiceAreaSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(
      400,
      parsed.error.issues[0]?.message ?? 'Invalid service area update data',
    );
  }

  const updated = await serviceAreaService.updateArea(
    getParamId(req),
    parsed.data,
  );

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Service area updated successfully',
    data: updated,
  });
});

export const updateAreaStatus = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = updateServiceAreaStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid status payload',
      );
    }

    const updated = await serviceAreaService.updateAreaStatus(
      getParamId(req),
      parsed.data.isActive,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: `Service area ${updated.isActive ? 'activated' : 'deactivated'} successfully`,
      data: updated,
    });
  },
);

export const deleteArea = catchAsync(async (req: Request, res: Response) => {
  await serviceAreaService.deleteArea(getParamId(req));

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Service area deleted successfully',
  });
});
