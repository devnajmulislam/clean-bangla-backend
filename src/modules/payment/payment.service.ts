import { randomUUID } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import { env } from '../../config/env.js';
import AppError from '../../errors/AppError.js';
import { CollectionRequest } from '../collectionRequest/collectionRequest.model.js';
import { createNotificationSafe } from '../notification/notification.service.js';
import {
  recordStatusHistory,
  RequestStatusHistory,
} from '../requestStatusHistory/requestStatusHistory.model.js';
import {
  Payment,
  type IPayment,
  type PaymentRecordStatus,
} from './payment.model.js';
import type { ListMyPaymentsQuery } from './payment.validation.js';
import {
  createSslCommerzSession,
  queryTransactionByTranId,
  validateSslCommerzTransaction,
} from './sslcommerz.client.js';
import { isValidTransactionId } from './sslcommerz.gateway.js';

const SSLCOMMERZ_MIN_BDT = 10;

export interface SafePaymentDTO {
  id: string;
  transactionId: string;
  requestId: string;
  requestNumber: string;
  customerId: string;
  amount: number;
  currency: string;
  status: string;
  gateway: string;
  paymentMethod: string | null;
  bankTranId: string | null;
  cardType: string | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractSafePaymentMethod(doc: IPayment): string | null {
  const gatewayResp = doc.gatewayResponse;
  if (gatewayResp && typeof gatewayResp === 'object') {
    const record = gatewayResp as Record<string, unknown>;
    const validation =
      record.validation && typeof record.validation === 'object'
        ? (record.validation as Record<string, unknown>)
        : null;
    const callback =
      record.callback && typeof record.callback === 'object'
        ? (record.callback as Record<string, unknown>)
        : null;

    const brandOrIssuer =
      normalizeOptionalString(validation?.card_brand) ??
      normalizeOptionalString(callback?.card_brand) ??
      normalizeOptionalString(validation?.card_issuer) ??
      normalizeOptionalString(callback?.card_issuer);
    if (brandOrIssuer) {
      return brandOrIssuer;
    }
  }

  const cardType = normalizeOptionalString(doc.cardType);
  if (cardType) {
    const [methodPrefix] = cardType.split('-');
    return normalizeOptionalString(methodPrefix) ?? cardType;
  }

  return null;
}

function toDTO(doc: IPayment): SafePaymentDTO {
  return {
    id: String(doc._id),
    transactionId: doc.transactionId,
    requestId: String(doc.requestId),
    requestNumber: doc.requestNumber,
    customerId: String(doc.customerId),
    amount: doc.amount,
    currency: doc.currency,
    status: doc.status,
    gateway: doc.gateway,
    paymentMethod: extractSafePaymentMethod(doc),
    bankTranId: normalizeOptionalString(doc.bankTranId),
    cardType: normalizeOptionalString(doc.cardType),
    paidAt: doc.paidAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function parseObjectId(id: string, label = 'ID'): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(id);
}

const ACTIVE_PAYMENT_STATUSES = ['INITIATED', 'PENDING'] as const;

/** A pending payment is only reconciled with the gateway once it is this old. */
const STALE_PENDING_MS = 30 * 60 * 1000;

/**
 * Grace period for a request lock / payment whose gateway session was never
 * created (e.g. the server crashed between locking the request and creating
 * the session). Such attempts cannot be paid, so they are safe to release.
 */
const ORPHAN_LOCK_MS = 2 * 60 * 1000;

type GatewayVerdict = 'PAID' | 'FAILED' | 'CANCELLED' | 'UNKNOWN';

const activeStatuses = (): PaymentRecordStatus[] => [
  ...ACTIVE_PAYMENT_STATUSES,
];

/**
 * Moves the request out of PENDING (to FAILED, which allows a retry) only when
 * no other active payment attempt remains for it.
 */
async function releaseRequestPaymentLock(
  requestId: mongoose.Types.ObjectId,
): Promise<void> {
  const stillActive = await Payment.exists({
    requestId,
    status: { $in: activeStatuses() },
  });
  if (stillActive) {
    return;
  }

  await CollectionRequest.updateOne(
    { _id: requestId, paymentStatus: 'PENDING' },
    { $set: { paymentStatus: 'FAILED' } },
  );
}

/**
 * Asks the gateway (server to server) what really happened to a transaction.
 *
 * - A successful payment is only accepted after the Order Validation API
 *   confirms it (verifyAndFinalizePayment).
 * - FAILED / CANCELLED is recorded only when the gateway itself reports it.
 * - Anything else (including gateway errors) returns UNKNOWN and leaves the
 *   payment untouched.
 */
async function reconcilePaymentWithGateway(
  payment: IPayment,
): Promise<GatewayVerdict> {
  const outcome = await queryTransactionByTranId(payment.transactionId);

  if (outcome.kind === 'PAID_CANDIDATE') {
    try {
      await verifyAndFinalizePayment(payment.transactionId, outcome.valId, {
        source: 'transaction-query',
      });
      return 'PAID';
    } catch {
      return 'UNKNOWN';
    }
  }

  if (outcome.kind === 'TERMINAL') {
    await Payment.updateOne(
      { _id: payment._id, status: { $in: activeStatuses() } },
      {
        $set: {
          status: outcome.status,
          gatewayStatus: outcome.gatewayStatus,
          gatewayResponse: {
            verifiedBy: 'transaction-query',
            gatewayStatus: outcome.gatewayStatus,
          },
        },
      },
    );
    await releaseRequestPaymentLock(payment.requestId);
    return outcome.status;
  }

  return 'UNKNOWN';
}

/**
 * Called when a request is still PENDING from an earlier attempt.
 * Never assumes failure because of age alone: a stale attempt is released only
 * when the gateway confirms it is FAILED / CANCELLED / EXPIRED, or when no
 * gateway session was ever created for it.
 */
async function settlePendingBeforeRetry(
  requestId: mongoose.Types.ObjectId,
): Promise<'PAID' | 'BLOCKED' | 'RELEASED'> {
  const activePayments = await Payment.find({
    requestId,
    status: { $in: activeStatuses() },
  });
  const now = Date.now();

  if (activePayments.length === 0) {
    // Orphaned lock: request marked PENDING but no attempt exists.
    const released = await CollectionRequest.updateOne(
      {
        _id: requestId,
        paymentStatus: 'PENDING',
        updatedAt: { $lt: new Date(now - ORPHAN_LOCK_MS) },
      },
      { $set: { paymentStatus: 'FAILED' } },
    );
    return released.modifiedCount > 0 ? 'RELEASED' : 'BLOCKED';
  }

  for (const payment of activePayments) {
    const ageMs = now - payment.createdAt.getTime();

    if (!payment.sessionKey) {
      if (ageMs < ORPHAN_LOCK_MS) {
        return 'BLOCKED';
      }
      await Payment.updateOne(
        {
          _id: payment._id,
          sessionKey: null,
          status: { $in: activeStatuses() },
        },
        { $set: { status: 'FAILED', gatewayStatus: 'SESSION_NEVER_CREATED' } },
      );
      continue;
    }

    if (ageMs < STALE_PENDING_MS) {
      return 'BLOCKED';
    }

    const verdict = await reconcilePaymentWithGateway(payment);
    if (verdict === 'PAID') {
      return 'PAID';
    }
    if (verdict === 'UNKNOWN') {
      return 'BLOCKED';
    }
  }

  await releaseRequestPaymentLock(requestId);
  return 'RELEASED';
}

export interface PaymentInitiationResult {
  gatewayUrl: string;
  transactionId: string;
  amount: number;
  currency: string;
}

export interface InitiatePaymentDeps {
  findRequestById: (
    requestObjectId: mongoose.Types.ObjectId,
  ) => Promise<InstanceType<typeof CollectionRequest> | null>;
  settlePendingBeforeRetry: (
    requestObjectId: mongoose.Types.ObjectId,
  ) => Promise<'PAID' | 'BLOCKED' | 'RELEASED'>;
  lockRequestForPayment: (params: {
    requestObjectId: mongoose.Types.ObjectId;
    customerObjectId: mongoose.Types.ObjectId;
    payableAmount: number;
  }) => Promise<{ paymentStatus: string } | null>;
  findCurrentRequestStatus: (
    requestObjectId: mongoose.Types.ObjectId,
  ) => Promise<{ paymentStatus: string; requestStatus: string } | null>;
  findCustomerSummary: (customerObjectId: mongoose.Types.ObjectId) => Promise<{
    name?: string | null;
    email?: string | null;
    phone?: string | null;
  } | null>;
  createPendingPayment: (params: {
    transactionId: string;
    requestObjectId: mongoose.Types.ObjectId;
    requestNumber: string;
    customerObjectId: mongoose.Types.ObjectId;
    amount: number;
    isDemo?: boolean;
  }) => Promise<IPayment>;
  saveSessionKey: (paymentDoc: IPayment, sessionKey: string) => Promise<void>;
  markPaymentInitFailed: (paymentId: mongoose.Types.ObjectId) => Promise<void>;
  rollbackRequestLock: (params: {
    requestObjectId: mongoose.Types.ObjectId;
    nextPaymentStatus: string;
  }) => Promise<void>;
  createGatewaySession: typeof createSslCommerzSession;
  backendUrl: string;
}

const defaultInitiatePaymentDeps: InitiatePaymentDeps = {
  findRequestById: (requestObjectId) =>
    CollectionRequest.findById(requestObjectId).exec(),
  settlePendingBeforeRetry,
  lockRequestForPayment: async ({
    requestObjectId,
    customerObjectId,
    payableAmount,
  }) =>
    CollectionRequest.findOneAndUpdate(
      {
        _id: requestObjectId,
        customerId: customerObjectId,
        requestStatus: 'AWAITING_PAYMENT',
        paymentStatus: { $in: ['UNPAID', 'FAILED'] },
        finalTotalFee: payableAmount,
      },
      { $set: { paymentStatus: 'PENDING' } },
      { new: false },
    ).exec(),
  findCurrentRequestStatus: (requestObjectId) =>
    CollectionRequest.findById(requestObjectId)
      .select('paymentStatus requestStatus')
      .exec(),
  findCustomerSummary: async (customerObjectId) => {
    const db = mongoose.connection.db;
    if (!db) return null;
    const doc = await db
      .collection('users')
      .findOne(
        { _id: customerObjectId },
        { projection: { name: 1, email: 1, phone: 1 } },
      );
    return doc as { name?: string | null; email?: string | null; phone?: string | null } | null;
  },
  createPendingPayment: ({
    transactionId,
    requestObjectId,
    requestNumber,
    customerObjectId,
    amount,
    isDemo,
  }) =>
    Payment.create({
      transactionId,
      requestId: requestObjectId,
      requestNumber,
      customerId: customerObjectId,
      amount,
      currency: 'BDT',
      status: 'PENDING',
      gateway: 'SSLCOMMERZ',
      isDemo: isDemo === true,
    }),
  saveSessionKey: async (paymentDoc, sessionKey) => {
    paymentDoc.sessionKey = sessionKey;
    await paymentDoc.save();
  },
  markPaymentInitFailed: async (paymentId) => {
    await Payment.updateOne(
      { _id: paymentId, status: { $in: activeStatuses() } },
      { $set: { status: 'FAILED', gatewayStatus: 'SESSION_INIT_FAILED' } },
    ).catch(() => undefined);
  },
  rollbackRequestLock: async ({ requestObjectId, nextPaymentStatus }) => {
    await CollectionRequest.updateOne(
      { _id: requestObjectId, paymentStatus: 'PENDING' },
      { $set: { paymentStatus: nextPaymentStatus } },
    ).catch(() => undefined);
  },
  createGatewaySession: createSslCommerzSession,
  backendUrl: env.BACKEND_URL,
};

export const initiatePaymentWithDeps = async (
  customerId: string,
  requestId: string,
  deps: Partial<InitiatePaymentDeps> = {},
): Promise<PaymentInitiationResult> => {
  const resolved: InitiatePaymentDeps = {
    ...defaultInitiatePaymentDeps,
    ...deps,
  };
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const requestDoc = await resolved.findRequestById(requestObjectId);
  if (!requestDoc) {
    throw new AppError(404, 'Collection request not found');
  }

  if (String(requestDoc.customerId) !== String(customerObjectId)) {
    throw new AppError(
      403,
      'Forbidden: you can only pay for your own collection requests',
    );
  }

  if (requestDoc.requestStatus !== 'AWAITING_PAYMENT') {
    throw new AppError(
      400,
      `Payment can only be initiated when request status is AWAITING_PAYMENT (current: ${requestDoc.requestStatus})`,
    );
  }

  if (requestDoc.paymentStatus === 'PAID') {
    throw new AppError(400, 'This collection request has already been paid');
  }

  const payableAmount = requestDoc.finalTotalFee;
  if (payableAmount === null || payableAmount === undefined) {
    throw new AppError(
      400,
      'Final fee has not been calculated for this request yet',
    );
  }

  if (payableAmount < SSLCOMMERZ_MIN_BDT) {
    throw new AppError(
      400,
      `Payable amount (৳${payableAmount.toFixed(2)}) is below the SSLCOMMERZ minimum of ৳${SSLCOMMERZ_MIN_BDT}.00 BDT`,
    );
  }

  if (requestDoc.paymentStatus === 'PENDING') {
    const settled = await resolved.settlePendingBeforeRetry(requestObjectId);
    if (settled === 'PAID') {
      throw new AppError(400, 'This collection request has already been paid');
    }
    if (settled === 'BLOCKED') {
      throw new AppError(
        409,
        'A payment attempt is already pending for this request. If you already paid, please wait for confirmation; otherwise try again shortly.',
      );
    }
  }

  // Atomic lock: only one concurrent initiation can move the request to
  // PENDING. The fee is part of the filter so the locked amount is the one
  // that was validated above.
  const lockedPrevious = await resolved.lockRequestForPayment({
    requestObjectId,
    customerObjectId,
    payableAmount,
  });

  if (!lockedPrevious) {
    const current = await resolved.findCurrentRequestStatus(requestObjectId);
    if (!current) {
      throw new AppError(404, 'Collection request not found');
    }
    if (current.paymentStatus === 'PAID') {
      throw new AppError(400, 'This collection request has already been paid');
    }
    if (current.paymentStatus === 'PENDING') {
      throw new AppError(
        409,
        'A payment attempt is already pending for this request',
      );
    }
    throw new AppError(
      409,
      'Payment cannot be initiated for this request right now. Please refresh and try again.',
    );
  }

  const previousPaymentStatus = lockedPrevious.paymentStatus;
  let paymentDoc: IPayment | null = null;

  try {
    const customerDoc = await resolved.findCustomerSummary(customerObjectId);

    const transactionId = `TXN-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;

    paymentDoc = await resolved.createPendingPayment({
      transactionId,
      requestObjectId,
      requestNumber: requestDoc.requestNumber,
      customerObjectId,
      amount: payableAmount,
      isDemo: requestDoc.isDemo === true,
    });

    const callbackBase = `${resolved.backendUrl}/api/v1/payments/sslcommerz`;

    const session = await resolved.createGatewaySession({
      tranId: transactionId,
      amount: payableAmount,
      currency: 'BDT',
      productName: `CleanBangla Pickup ${requestDoc.requestNumber}`,
      customerName:
        typeof customerDoc?.name === 'string' && customerDoc.name
          ? customerDoc.name
          : 'CleanBangla Customer',
      customerEmail:
        typeof customerDoc?.email === 'string' && customerDoc.email
          ? customerDoc.email
          : 'customer@cleanbangla.local',
      customerPhone:
        typeof customerDoc?.phone === 'string' && customerDoc.phone
          ? customerDoc.phone
          : '01700000000',
      customerAddress: requestDoc.pickupAddress.addressDetails,
      customerCity: requestDoc.pickupAddress.city,
      successUrl: `${callbackBase}/success`,
      failUrl: `${callbackBase}/fail`,
      cancelUrl: `${callbackBase}/cancel`,
      ipnUrl: `${callbackBase}/ipn`,
    });

    await resolved.saveSessionKey(paymentDoc, session.sessionKey);

    return {
      gatewayUrl: session.gatewayPageUrl,
      transactionId: paymentDoc.transactionId,
      amount: paymentDoc.amount,
      currency: paymentDoc.currency,
    };
  } catch (err) {
    if (paymentDoc) {
      await resolved.markPaymentInitFailed(
        paymentDoc._id as mongoose.Types.ObjectId,
      );
    }

    // Roll the lock back: a payment record exists -> FAILED (retry allowed);
    // nothing was created -> restore the previous status exactly.
    await resolved.rollbackRequestLock({
      requestObjectId,
      nextPaymentStatus: paymentDoc ? 'FAILED' : previousPaymentStatus,
    });

    throw err;
  }
};

export const initiatePayment = async (
  customerId: string,
  requestId: string,
) => initiatePaymentWithDeps(customerId, requestId);

export interface VerifyAndFinalizePaymentDeps {
  findPaymentByTranId: (tranId: string) => Promise<IPayment | null>;
  validateTransaction: typeof validateSslCommerzTransaction;
  markValidationMismatch: (params: {
    payment: IPayment;
    valId: string;
    validationStatus: string;
    gatewayPayload: Record<string, unknown>;
    validation: Awaited<ReturnType<typeof validateSslCommerzTransaction>>;
  }) => Promise<void>;
  finalizePaidTransaction: (params: {
    payment: IPayment;
    valId: string;
    validation: Awaited<ReturnType<typeof validateSslCommerzTransaction>>;
    gatewayPayload: Record<string, unknown>;
  }) => Promise<InstanceType<typeof CollectionRequest> | null>;
  sendNotification: typeof createNotificationSafe;
}

const defaultVerifyAndFinalizePaymentDeps: VerifyAndFinalizePaymentDeps = {
  findPaymentByTranId: (tranId) => Payment.findOne({ transactionId: tranId }).exec(),
  validateTransaction: validateSslCommerzTransaction,
  markValidationMismatch: async ({
    payment,
    valId,
    validationStatus,
    gatewayPayload,
    validation,
  }) => {
    await Payment.updateOne(
      { _id: payment._id, status: { $in: ['INITIATED', 'PENDING'] } },
      {
        $set: {
          status: 'FAILED',
          valId,
          gatewayStatus: `VALIDATION_MISMATCH:${validationStatus}`,
          gatewayResponse: { callback: gatewayPayload, validation },
        },
      },
    );
    await releaseRequestPaymentLock(payment.requestId);
  },
  finalizePaidTransaction: async ({
    payment,
    valId,
    validation,
    gatewayPayload,
  }) => {
    const now = new Date();
    const applyPaidUpdate = async (session?: ClientSession) => {
      const paidPayment = await Payment.findOneAndUpdate(
        {
          _id: payment._id,
          status: { $in: ['INITIATED', 'PENDING', 'FAILED', 'CANCELLED'] },
        },
        {
          $set: {
            status: 'PAID',
            valId,
            bankTranId:
              typeof validation.bank_tran_id === 'string'
                ? validation.bank_tran_id
                : null,
            cardType:
              typeof validation.card_type === 'string'
                ? validation.card_type
                : null,
            gatewayStatus: validation.status,
            gatewayResponse: { callback: gatewayPayload, validation },
            paidAt: now,
          },
        },
        { new: true, session },
      );

      if (!paidPayment) {
        return null;
      }

      const updatedReq = await CollectionRequest.findOneAndUpdate(
        {
          _id: payment.requestId,
          requestStatus: 'AWAITING_PAYMENT',
          paymentStatus: { $ne: 'PAID' },
        },
        {
          $set: {
            paymentStatus: 'PAID',
            requestStatus: 'PAID',
          },
        },
        { new: true, session },
      );

      if (!updatedReq) {
        throw new AppError(
          409,
          'Collection request is already paid or not awaiting payment',
        );
      }

      await recordStatusHistory(
        {
          requestId: updatedReq._id as mongoose.Types.ObjectId,
          status: 'PAID',
          changedBy: payment.customerId,
          changedByRole: 'CUSTOMER',
          note: `Payment verified via SSLCOMMERZ (${payment.transactionId}, ৳${payment.amount.toFixed(2)} ${payment.currency})`,
        },
        session,
      );

      return updatedReq;
    };

    let finalizedReq: InstanceType<typeof CollectionRequest> | null = null;
    const session = await mongoose.startSession();
    try {
      try {
        await session.withTransaction(async () => {
          finalizedReq = await applyPaidUpdate(session);
        });
      } catch (txError) {
        const isTxUnsupported =
          txError instanceof Error &&
          (txError.message.includes('Transaction numbers are only allowed') ||
            txError.message.includes('replica set'));

        if (!isTxUnsupported) {
          throw txError;
        }

        const stepStart = new Date();
        try {
          finalizedReq = await applyPaidUpdate();
        } catch (standaloneErr) {
          await Payment.updateOne(
            { _id: payment._id, status: 'PAID' },
            { $set: { status: 'PENDING', paidAt: null } },
          );
          await CollectionRequest.updateOne(
            { _id: payment.requestId, requestStatus: 'PAID' },
            {
              $set: {
                requestStatus: 'AWAITING_PAYMENT',
                paymentStatus: 'PENDING',
              },
            },
          );
          await RequestStatusHistory.deleteMany({
            requestId: payment.requestId,
            status: 'PAID',
            createdAt: { $gte: stepStart },
          });
          throw standaloneErr;
        }
      }
    } finally {
      await session.endSession();
    }

    return finalizedReq;
  },
  sendNotification: createNotificationSafe,
};

export const verifyAndFinalizePaymentWithDeps = async (
  tranId: string,
  valId: string,
  gatewayPayload: Record<string, unknown>,
  deps: Partial<VerifyAndFinalizePaymentDeps> = {},
): Promise<{
  status: 'PAID' | 'ALREADY_PAID' | 'FAILED';
  transactionId: string;
  requestId: string;
}> => {
  const resolved: VerifyAndFinalizePaymentDeps = {
    ...defaultVerifyAndFinalizePaymentDeps,
    ...deps,
  };

  if (!isValidTransactionId(tranId)) {
    throw new AppError(400, 'Invalid transaction ID');
  }

  const payment = await resolved.findPaymentByTranId(tranId);
  if (!payment) {
    throw new AppError(404, 'Payment transaction not found');
  }

  // Idempotent return if already verified and PAID
  if (payment.status === 'PAID') {
    return {
      status: 'ALREADY_PAID',
      transactionId: payment.transactionId,
      requestId: String(payment.requestId),
    };
  }

  const validation = await resolved.validateTransaction(valId);
  const isValidStatus =
    validation.status === 'VALID' || validation.status === 'VALIDATED';

  const validatedAmount = Number(validation.amount);
  const validatedCurrency = (
    validation.currency_type ||
    validation.currency ||
    ''
  )
    .toString()
    .toUpperCase();

  const matchesTranId = validation.tran_id === payment.transactionId;
  const matchesAmount =
    Number.isFinite(validatedAmount) &&
    Math.abs(validatedAmount - payment.amount) < 0.01;
  const matchesCurrency = validatedCurrency === payment.currency;

  if (!isValidStatus || !matchesTranId || !matchesAmount || !matchesCurrency) {
    // Only a gateway-confirmed record of THIS transaction whose amount or
    // currency differs is recorded as a terminal mismatch. A bad/forged/foreign
    // val_id (invalid status or different tran_id) must never change state.
    if (isValidStatus && matchesTranId) {
      await resolved.markValidationMismatch({
        payment,
        valId,
        validationStatus: validation.status,
        gatewayPayload,
        validation,
      });
    }
    throw new AppError(400, 'Payment validation failed or mismatched');
  }

  const finalizedReq = await resolved.finalizePaidTransaction({
    payment,
    valId,
    validation,
    gatewayPayload,
  });

  const updatedToPaid = Boolean(finalizedReq);

  if (updatedToPaid && finalizedReq) {
    await resolved.sendNotification({
      userId: finalizedReq.customerId,
      title: 'Payment Successful',
      message: `Your payment of ৳${payment.amount.toFixed(2)} for request ${finalizedReq.requestNumber} has been verified.`,
      type: 'PAYMENT',
      relatedRequestId: finalizedReq._id as mongoose.Types.ObjectId,
    });

    if (finalizedReq.assignedOperatorId) {
      await resolved.sendNotification({
        userId: finalizedReq.assignedOperatorId,
        title: 'Customer Payment Received',
        message: `Payment for request ${finalizedReq.requestNumber} has been completed.`,
        type: 'PAYMENT',
        relatedRequestId: finalizedReq._id as mongoose.Types.ObjectId,
      });
    }
  }

  return {
    status: updatedToPaid ? 'PAID' : 'ALREADY_PAID',
    transactionId: payment.transactionId,
    requestId: String(payment.requestId),
  };
};

export const verifyAndFinalizePayment = async (
  tranId: string,
  valId: string,
  gatewayPayload: Record<string, unknown>,
) => verifyAndFinalizePaymentWithDeps(tranId, valId, gatewayPayload);

export interface HandlePaymentFailureOrCancelDeps {
  findPaymentByTranId: (tranId: string) => Promise<IPayment | null>;
  reconcileWithGateway: (payment: IPayment) => Promise<GatewayVerdict>;
  findPaymentById: (
    paymentId: unknown,
  ) => Promise<{ status: string } | null>;
}

const defaultHandlePaymentFailureOrCancelDeps: HandlePaymentFailureOrCancelDeps =
  {
    findPaymentByTranId: (tranId) =>
      Payment.findOne({ transactionId: tranId }).exec(),
    reconcileWithGateway: reconcilePaymentWithGateway,
    findPaymentById: (paymentId) => Payment.findById(paymentId).exec(),
  };

export const handlePaymentFailureOrCancelWithDeps = async (
  tranId: string,
  deps: Partial<HandlePaymentFailureOrCancelDeps> = {},
): Promise<{ transactionId: string; requestId: string; status: string }> => {
  const resolved: HandlePaymentFailureOrCancelDeps = {
    ...defaultHandlePaymentFailureOrCancelDeps,
    ...deps,
  };

  if (!isValidTransactionId(tranId)) {
    throw new AppError(400, 'Invalid transaction ID');
  }

  const payment = await resolved.findPaymentByTranId(tranId);
  if (!payment) {
    throw new AppError(404, 'Payment transaction not found');
  }

  const summarize = (status: string) => ({
    transactionId: payment.transactionId,
    requestId: String(payment.requestId),
    status,
  });

  // Never downgrade a PAID payment, and never rewrite an already settled one.
  if (payment.status !== 'INITIATED' && payment.status !== 'PENDING') {
    return summarize(payment.status);
  }

  // The unauthenticated fail/cancel/IPN callback is only a hint. State changes
  // only after the gateway confirms the outcome server to server; if the
  // gateway cannot confirm, the payment stays PENDING.
  await resolved.reconcileWithGateway(payment);

  const fresh = await resolved.findPaymentById(payment._id);
  const settled = fresh?.status ?? payment.status;
  return summarize(
    settled === 'PAID' || settled === 'FAILED' || settled === 'CANCELLED'
      ? settled
      : 'PENDING',
  );
};

export const handlePaymentFailureOrCancel = async (tranId: string) =>
  handlePaymentFailureOrCancelWithDeps(tranId);

export interface GetMyPaymentsDeps {
  findPayments: (params: {
    filter: Record<string, unknown>;
    skip: number;
    limit: number;
  }) => Promise<IPayment[]>;
  countPayments: (filter: Record<string, unknown>) => Promise<number>;
}

const defaultGetMyPaymentsDeps: GetMyPaymentsDeps = {
  findPayments: ({ filter, skip, limit }) =>
    Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).exec(),
  countPayments: (filter) => Payment.countDocuments(filter).exec(),
};

export const getMyPaymentsWithDeps = async (
  customerId: string,
  query: ListMyPaymentsQuery,
  deps: Partial<GetMyPaymentsDeps> = {},
) => {
  const resolved: GetMyPaymentsDeps = {
    ...defaultGetMyPaymentsDeps,
    ...deps,
  };
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const filter: Record<string, unknown> = { customerId: customerObjectId };
  if (query.status) {
    filter.status = query.status;
  }

  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    resolved.findPayments({ filter, skip, limit: query.limit }),
    resolved.countPayments(filter),
  ]);

  return {
    data: docs.map(toDTO),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
};

export const getMyPayments = async (
  customerId: string,
  query: ListMyPaymentsQuery,
) => getMyPaymentsWithDeps(customerId, query);

export interface GetMyPaymentByTransactionIdDeps {
  findPaymentByTransactionId: (
    transactionId: string,
  ) => Promise<IPayment | null>;
}

const defaultGetMyPaymentByTransactionIdDeps: GetMyPaymentByTransactionIdDeps = {
  findPaymentByTransactionId: (transactionId) =>
    Payment.findOne({ transactionId }).exec(),
};

export const getMyPaymentByTransactionIdWithDeps = async (
  customerId: string,
  transactionId: string,
  deps: Partial<GetMyPaymentByTransactionIdDeps> = {},
): Promise<SafePaymentDTO> => {
  const resolved: GetMyPaymentByTransactionIdDeps = {
    ...defaultGetMyPaymentByTransactionIdDeps,
    ...deps,
  };
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const normalizedTranId = transactionId.trim();
  if (!normalizedTranId) {
    throw new AppError(400, 'Transaction ID is required');
  }

  const payment =
    await resolved.findPaymentByTransactionId(normalizedTranId);

  if (!payment) {
    throw new AppError(404, 'Payment transaction not found');
  }

  if (String(payment.customerId) !== String(customerObjectId)) {
    throw new AppError(
      403,
      'Forbidden: you can only view your own payment transactions',
    );
  }

  return toDTO(payment);
};

export const getMyPaymentByTransactionId = async (
  customerId: string,
  transactionId: string,
): Promise<SafePaymentDTO> =>
  getMyPaymentByTransactionIdWithDeps(customerId, transactionId);
