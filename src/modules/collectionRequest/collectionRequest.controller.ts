import type { Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import { uploadImageBuffer } from '../../utils/cloudinary.js';
import sendResponse from '../../utils/sendResponse.js';
import * as analyticsService from './analytics.service.js';
import * as collectionRequestService from './collectionRequest.service.js';
import {
  cancelRequestSchema,
  createCollectionRequestSchema,
  listMyRequestsQuerySchema,
  parseIdempotencyKeyHeader,
} from './collectionRequest.validation.js';

function getParamId(req: Request): string {
  const raw = req.params.id;
  if (typeof raw !== 'string' || !raw) {
    throw new AppError(400, 'Collection request ID is required');
  }
  return raw;
}

export const uploadWasteImage = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.file) {
      throw new AppError(400, 'Image file is required');
    }

    const uploaded = await uploadImageBuffer(
      req.file.buffer,
      'clean-bangla/waste-requests',
    );

    sendResponse(res, {
      statusCode: 201,
      success: true,
      message: 'Waste image uploaded successfully',
      data: uploaded,
    });
  },
);

export const getMyAnalytics = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const analytics = await analyticsService.getCustomerAnalytics(req.user.id);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Customer dashboard analytics retrieved successfully',
      data: analytics,
    });
  },
);

export const createCollectionRequest = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const idempotencyKey = parseIdempotencyKeyHeader(
      req.header('idempotency-key'),
    );

    const parsed = createCollectionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid collection request data',
      );
    }

    const created = await collectionRequestService.createCollectionRequest(
      req.user.id,
      parsed.data,
      { idempotencyKey, isDemo: req.user.isDemo === true },
    );

    sendResponse(res, {
      statusCode: 201,
      success: true,
      message: 'Collection request submitted successfully',
      data: created,
    });
  },
);

export const listMyRequests = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = listMyRequestsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await collectionRequestService.listMyRequests(
      req.user.id,
      parsed.data,
    );

    res.status(200).json({
      success: true,
      message: 'Collection requests retrieved successfully',
      meta: result.meta,
      stats: result.stats,
      data: result.data,
    });
  },
);

export const getMyRequestById = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const requestDetails = await collectionRequestService.getMyRequestById(
      req.user.id,
      getParamId(req),
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Collection request retrieved successfully',
      data: requestDetails,
    });
  },
);

export const cancelMyRequest = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = cancelRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid cancellation payload',
      );
    }

    const updated = await collectionRequestService.cancelMyRequest(
      req.user.id,
      getParamId(req),
      parsed.data.reason,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Collection request cancelled successfully',
      data: updated,
    });
  },
);
