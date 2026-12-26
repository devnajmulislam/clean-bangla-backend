import type { Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import { uploadImageBuffer } from '../../utils/cloudinary.js';
import sendResponse from '../../utils/sendResponse.js';
import * as operatorRequestService from './operatorCollectionRequest.service.js';
import {
  listOperatorRequestsQuerySchema,
  processRecyclingSchema,
  recordCollectionSchema,
  schedulePickupSchema,
} from './operatorCollectionRequest.validation.js';

function getParamId(req: Request): string {
  const raw = req.params.id;
  if (typeof raw !== 'string' || !raw) {
    throw new AppError(400, 'Collection request ID is required');
  }
  return raw;
}

export const getDashboardStats = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const stats = await operatorRequestService.getOperatorDashboardStats(
      req.user.id,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operator dashboard statistics retrieved successfully',
      data: stats,
    });
  },
);

export const uploadCollectionProof = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.file) {
      throw new AppError(400, 'Image file is required');
    }

    const uploaded = await uploadImageBuffer(
      req.file.buffer,
      'clean-bangla/collection-proofs',
    );

    sendResponse(res, {
      statusCode: 201,
      success: true,
      message: 'Collection proof image uploaded successfully',
      data: uploaded,
    });
  },
);

export const listAssignedRequests = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = listOperatorRequestsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await operatorRequestService.listOperatorRequests(
      req.user.id,
      parsed.data,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Assigned collection requests retrieved successfully',
      meta: result.meta,
      data: result.data,
    });
  },
);

export const getAssignedRequestById = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const details = await operatorRequestService.getOperatorRequestById(
      req.user.id,
      getParamId(req),
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Collection request retrieved successfully',
      data: details,
    });
  },
);

export const schedulePickup = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = schedulePickupSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid schedule data',
      );
    }

    const updated = await operatorRequestService.schedulePickup(
      req.user.id,
      getParamId(req),
      parsed.data,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Pickup scheduled successfully',
      data: updated,
    });
  },
);

export const recordCollection = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = recordCollectionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid collection data',
      );
    }

    const updated = await operatorRequestService.recordCollection(
      req.user.id,
      getParamId(req),
      parsed.data,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Collection recorded successfully',
      data: updated,
    });
  },
);

export const processRecycling = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = processRecyclingSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid recycling processing data',
      );
    }

    const updated = await operatorRequestService.processRecycling(
      req.user.id,
      getParamId(req),
      parsed.data,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message:
        updated.requestStatus === 'COMPLETED'
          ? 'All categories processed and request completed'
          : 'Category recycling details saved',
      data: updated,
    });
  },
);
