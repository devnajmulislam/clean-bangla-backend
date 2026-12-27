import type { Request, Response } from 'express';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import sendResponse from '../../utils/sendResponse.js';
import * as operatorService from './operator.service.js';
import {
  createOperatorSchema,
  listOperatorsQuerySchema,
  updateOperatorSchema,
  updateOperatorStatusSchema,
} from './operator.validation.js';

function getParamId(req: Request): string {
  const raw = req.params.id;
  if (typeof raw !== 'string' || !raw) {
    throw new AppError(400, 'Operator ID is required');
  }
  return raw;
}

export const createOperator = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = createOperatorSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid operator data',
      );
    }

    const result = await operatorService.createOperator(parsed.data);

    sendResponse(res, {
      statusCode: 201,
      success: true,
      message: 'Operator created successfully',
      data: result,
    });
  },
);

export const listOperators = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = listOperatorsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await operatorService.listOperators(parsed.data, {
      isDemoOnly: req.user?.isDemo === true,
    });

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operators retrieved successfully',
      meta: result.meta,
      data: result.data,
    });
  },
);

export const getOperatorById = catchAsync(
  async (req: Request, res: Response) => {
    const operator = await operatorService.getOperatorById(getParamId(req), {
      isDemoOnly: req.user?.isDemo === true,
    });

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operator retrieved successfully',
      data: operator,
    });
  },
);

export const getOperatorDetails = catchAsync(
  async (req: Request, res: Response) => {
    const details = await operatorService.getOperatorDetails(getParamId(req), {
      isDemoOnly: req.user?.isDemo === true,
    });

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operator details retrieved successfully',
      data: details,
    });
  },
);

export const updateOperator = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = updateOperatorSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid operator update data',
      );
    }

    const updated = await operatorService.updateOperator(
      getParamId(req),
      parsed.data,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operator updated successfully',
      data: updated,
    });
  },
);

export const updateOperatorStatus = catchAsync(
  async (req: Request, res: Response) => {
    const parsed = updateOperatorStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid status payload',
      );
    }

    const updated = await operatorService.updateOperatorStatus(
      getParamId(req),
      parsed.data.isActive,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: `Operator ${updated.isActive ? 'activated' : 'deactivated'} successfully`,
      data: updated,
    });
  },
);

export const deleteOperator = catchAsync(
  async (req: Request, res: Response) => {
    await operatorService.deleteOperator(getParamId(req));

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Operator deleted successfully',
    });
  },
);
