import type { Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import sendResponse from '../../utils/sendResponse.js';
import * as adminCollectionRequestService from './adminCollectionRequest.service.js';
import * as analyticsService from './analytics.service.js';
import {
  adminAnalyticsQuerySchema,
  approveRequestSchema,
  assignOperatorSchema,
  listAdminRequestsQuerySchema,
  rejectRequestSchema,
} from './adminCollectionRequest.validation.js';

function getParamId(req: Request): string {
  const raw = req.params.id;
  if (typeof raw !== 'string' || !raw) {
    throw new AppError(400, 'Collection request ID is required');
  }
  return raw;
}

export const getAdminAnalytics = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = adminAnalyticsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid analytics query parameters',
      );
    }

    const analytics = await analyticsService.getAdminAnalytics({
      ...parsed.data,
      isDemoOnly: req.user?.isDemo === true,
    });

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Admin dashboard analytics retrieved successfully',
      data: analytics,
    });
  },
);

export const listAdminRequests = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = listAdminRequestsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await adminCollectionRequestService.listAdminRequests(
      parsed.data,
      { isDemoOnly: req.user?.isDemo === true },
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

export const getAdminRequestById = catchAsync(
  async (req: Request, res: Response) => {
    const details = await adminCollectionRequestService.getAdminRequestById(
      getParamId(req),
      { isDemoOnly: req.user?.isDemo === true },
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Collection request retrieved successfully',
      data: details,
    });
  },
);

export const approveRequest = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = approveRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid approval payload',
      );
    }

    const updated = await adminCollectionRequestService.approveRequest(
      req.user.id,
      getParamId(req),
      parsed.data.note,
      { isDemoOnly: req.user.isDemo === true },
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Collection request approved successfully',
      data: updated,
    });
  },
);

export const rejectRequest = catchAsync(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required');
  }

  const parsed = rejectRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(
      400,
      parsed.error.issues[0]?.message ?? 'Rejection reason is required',
    );
  }

  const updated = await adminCollectionRequestService.rejectRequest(
    req.user.id,
    getParamId(req),
    parsed.data.rejectionReason,
    { isDemoOnly: req.user.isDemo === true },
  );

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Collection request rejected successfully',
    data: updated,
  });
});

export const assignOperator = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = assignOperatorSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Valid operator ID is required',
      );
    }

    const updated = await adminCollectionRequestService.assignOperator(
      req.user.id,
      getParamId(req),
      parsed.data.operatorId,
      { isDemoOnly: req.user.isDemo === true },
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operator assigned successfully',
      data: updated,
    });
  },
);

export const reassignOperator = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = assignOperatorSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Valid operator ID is required',
      );
    }

    const updated = await adminCollectionRequestService.reassignOperator(
      req.user.id,
      getParamId(req),
      parsed.data.operatorId,
      { isDemoOnly: req.user.isDemo === true },
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operator reassigned successfully',
      data: updated,
    });
  },
);
