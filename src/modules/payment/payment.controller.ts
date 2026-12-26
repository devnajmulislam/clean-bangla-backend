import type { Request, Response } from 'express';
import { env } from '../../config/env.js';
import AppError from '../../errors/AppError.js';
import catchAsync from '../../utils/catchAsync.js';
import sendResponse from '../../utils/sendResponse.js';
import * as paymentService from './payment.service.js';
import {
  initiatePaymentSchema,
  listMyPaymentsQuerySchema,
} from './payment.validation.js';

function extractCallbackPayload(req: Request): Record<string, unknown> {
  const queryObj =
    req.query && typeof req.query === 'object' ? req.query : {};
  const bodyObj =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>)
      : {};
  return { ...queryObj, ...bodyObj };
}

function getStringField(
  obj: Record<string, unknown>,
  key: string,
): string | null {
  const val = obj[key];
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

export const initiatePayment = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = initiatePaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid payment initiation request',
      );
    }

    const result = await paymentService.initiatePayment(
      req.user.id,
      parsed.data.requestId,
    );

    sendResponse(res, {
      statusCode: 201,
      success: true,
      message: 'Payment session initialized successfully',
      data: result,
    });
  },
);

export const handleSslCommerzSuccess = catchAsync(
  async (req: Request, res: Response) => {
    const payload = extractCallbackPayload(req);
    const tranId = getStringField(payload, 'tran_id');
    const valId = getStringField(payload, 'val_id');

    const resultBase = `${env.FRONTEND_URL}/dashboard/payment/result`;

    if (!tranId || !valId) {
      res.redirect(303, `${resultBase}?status=failed`);
      return;
    }

    try {
      const verified = await paymentService.verifyAndFinalizePayment(
        tranId,
        valId,
        payload,
      );
      res.redirect(
        303,
        `${resultBase}?status=success&tran_id=${encodeURIComponent(verified.transactionId)}&requestId=${encodeURIComponent(verified.requestId)}`,
      );
    } catch {
      res.redirect(
        303,
        `${resultBase}?status=failed&tran_id=${encodeURIComponent(tranId)}`,
      );
    }
  },
);

export const handleSslCommerzFail = catchAsync(
  async (req: Request, res: Response) => {
    const payload = extractCallbackPayload(req);
    const tranId = getStringField(payload, 'tran_id');
    const resultBase = `${env.FRONTEND_URL}/dashboard/payment/result`;

    if (!tranId) {
      res.redirect(303, `${resultBase}?status=failed`);
      return;
    }

    try {
      const result = await paymentService.handlePaymentFailureOrCancel(
        tranId,
        'FAILED',
        payload,
      );
      const targetStatus = result.status === 'PAID' ? 'success' : 'failed';
      res.redirect(
        303,
        `${resultBase}?status=${targetStatus}&tran_id=${encodeURIComponent(result.transactionId)}&requestId=${encodeURIComponent(result.requestId)}`,
      );
    } catch {
      res.redirect(
        303,
        `${resultBase}?status=failed&tran_id=${encodeURIComponent(tranId)}`,
      );
    }
  },
);

export const handleSslCommerzCancel = catchAsync(
  async (req: Request, res: Response) => {
    const payload = extractCallbackPayload(req);
    const tranId = getStringField(payload, 'tran_id');
    const resultBase = `${env.FRONTEND_URL}/dashboard/payment/result`;

    if (!tranId) {
      res.redirect(303, `${resultBase}?status=cancelled`);
      return;
    }

    try {
      const result = await paymentService.handlePaymentFailureOrCancel(
        tranId,
        'CANCELLED',
        payload,
      );
      const targetStatus = result.status === 'PAID' ? 'success' : 'cancelled';
      res.redirect(
        303,
        `${resultBase}?status=${targetStatus}&tran_id=${encodeURIComponent(result.transactionId)}&requestId=${encodeURIComponent(result.requestId)}`,
      );
    } catch {
      res.redirect(
        303,
        `${resultBase}?status=cancelled&tran_id=${encodeURIComponent(tranId)}`,
      );
    }
  },
);

export const handleSslCommerzIpn = catchAsync(
  async (req: Request, res: Response) => {
    const payload = extractCallbackPayload(req);
    const tranId = getStringField(payload, 'tran_id');
    const valId = getStringField(payload, 'val_id');
    const gatewayStatus = getStringField(payload, 'status')?.toUpperCase();

    if (!tranId) {
      throw new AppError(400, 'Missing tran_id in IPN payload');
    }

    if (gatewayStatus === 'FAILED' || gatewayStatus === 'CANCELLED') {
      const outcome = gatewayStatus === 'CANCELLED' ? 'CANCELLED' : 'FAILED';
      const result = await paymentService.handlePaymentFailureOrCancel(
        tranId,
        outcome,
        payload,
      );
      sendResponse(res, {
        statusCode: 200,
        success: true,
        message: 'IPN processed',
        data: result,
      });
      return;
    }

    if (!valId) {
      throw new AppError(400, 'Missing val_id in IPN payload');
    }

    const result = await paymentService.verifyAndFinalizePayment(
      tranId,
      valId,
      payload,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'IPN verified and processed',
      data: result,
    });
  },
);

export const listMyPayments = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const parsed = listMyPaymentsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid query parameters',
      );
    }

    const result = await paymentService.getMyPayments(req.user.id, parsed.data);

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Payment history retrieved successfully',
      meta: result.meta,
      data: result.data,
    });
  },
);

export const getMyPaymentByTransactionId = catchAsync(
  async (req: Request, res: Response) => {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const transactionId = req.params.transactionId;
    if (typeof transactionId !== 'string' || !transactionId) {
      throw new AppError(400, 'Transaction ID is required');
    }

    const payment = await paymentService.getMyPaymentByTransactionId(
      req.user.id,
      transactionId,
    );

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: 'Payment details retrieved successfully',
      data: payment,
    });
  },
);
