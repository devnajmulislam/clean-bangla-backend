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
import { Payment, type IPayment } from './payment.model.js';
import type { ListMyPaymentsQuery } from './payment.validation.js';
import {
  createSslCommerzSession,
  validateSslCommerzTransaction,
} from './sslcommerz.client.js';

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
  bankTranId: string | null;
  cardType: string | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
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
    bankTranId: doc.bankTranId,
    cardType: doc.cardType,
    paidAt: doc.paidAt,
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

export const initiatePayment = async (
  customerId: string,
  requestId: string,
) => {
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const requestObjectId = parseObjectId(requestId, 'request ID');

  const requestDoc = await CollectionRequest.findById(requestObjectId);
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

  if (requestDoc.paymentStatus === 'PENDING') {
    const existingPending = await Payment.findOne({
      requestId: requestObjectId,
      status: 'PENDING',
    });
    if (existingPending) {
      throw new AppError(
        409,
        'A payment attempt is already pending for this request',
      );
    }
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

  const db = mongoose.connection.db;
  const customerDoc = db
    ? await db
        .collection('users')
        .findOne(
          { _id: customerObjectId },
          { projection: { name: 1, email: 1, phone: 1 } },
        )
    : null;

  const transactionId = `TXN-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;

  const paymentDoc = await Payment.create({
    transactionId,
    requestId: requestObjectId,
    requestNumber: requestDoc.requestNumber,
    customerId: customerObjectId,
    amount: payableAmount,
    currency: 'BDT',
    status: 'PENDING',
    gateway: 'SSLCOMMERZ',
  });

  await CollectionRequest.updateOne(
    { _id: requestObjectId },
    { $set: { paymentStatus: 'PENDING' } },
  );

  const callbackBase = `${env.BACKEND_URL}/api/v1/payments/sslcommerz`;

  try {
    const session = await createSslCommerzSession({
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

    paymentDoc.sessionKey = session.sessionKey;
    await paymentDoc.save();

    return {
      gatewayUrl: session.gatewayPageUrl,
      transactionId: paymentDoc.transactionId,
      amount: paymentDoc.amount,
      currency: paymentDoc.currency,
    };
  } catch (err) {
    paymentDoc.status = 'FAILED';
    paymentDoc.gatewayStatus = 'SESSION_INIT_FAILED';
    await paymentDoc.save();

    await CollectionRequest.updateOne(
      { _id: requestObjectId, paymentStatus: 'PENDING' },
      { $set: { paymentStatus: 'FAILED' } },
    );

    throw err;
  }
};

export const verifyAndFinalizePayment = async (
  tranId: string,
  valId: string,
  gatewayPayload: Record<string, unknown>,
): Promise<{ status: 'PAID' | 'ALREADY_PAID' | 'FAILED'; transactionId: string; requestId: string }> => {
  const payment = await Payment.findOne({ transactionId: tranId });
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

  const validation = await validateSslCommerzTransaction(valId);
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
    await Payment.updateOne(
      { _id: payment._id, status: { $in: ['INITIATED', 'PENDING'] } },
      {
        $set: {
          status: 'FAILED',
          valId,
          gatewayStatus: `VALIDATION_MISMATCH:${validation.status}`,
          gatewayResponse: { callback: gatewayPayload, validation },
        },
      },
    );
    await CollectionRequest.updateOne(
      { _id: payment.requestId, paymentStatus: 'PENDING' },
      { $set: { paymentStatus: 'FAILED' } },
    );
    throw new AppError(400, 'Payment validation failed or mismatched');
  }

  const now = new Date();
  let updatedToPaid = false;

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

  let finalizedReq = null;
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
          { $set: { requestStatus: 'AWAITING_PAYMENT', paymentStatus: 'PENDING' } },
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

  updatedToPaid = Boolean(finalizedReq);

  if (updatedToPaid && finalizedReq) {
    const reqDoc = finalizedReq as InstanceType<typeof CollectionRequest>;
    await createNotificationSafe({
      userId: reqDoc.customerId,
      title: 'Payment Successful',
      message: `Your payment of ৳${payment.amount.toFixed(2)} for request ${reqDoc.requestNumber} has been verified.`,
      type: 'PAYMENT',
      relatedRequestId: reqDoc._id as mongoose.Types.ObjectId,
    });

    if (reqDoc.assignedOperatorId) {
      await createNotificationSafe({
        userId: reqDoc.assignedOperatorId,
        title: 'Customer Payment Received',
        message: `Payment for request ${reqDoc.requestNumber} has been completed.`,
        type: 'PAYMENT',
        relatedRequestId: reqDoc._id as mongoose.Types.ObjectId,
      });
    }
  }

  return {
    status: updatedToPaid ? 'PAID' : 'ALREADY_PAID',
    transactionId: payment.transactionId,
    requestId: String(payment.requestId),
  };
};

export const handlePaymentFailureOrCancel = async (
  tranId: string,
  outcome: 'FAILED' | 'CANCELLED',
  gatewayPayload: Record<string, unknown>,
): Promise<{ transactionId: string; requestId: string; status: string }> => {
  const payment = await Payment.findOne({ transactionId: tranId });
  if (!payment) {
    throw new AppError(404, 'Payment transaction not found');
  }

  // Never downgrade an already PAID payment
  if (payment.status === 'PAID') {
    return {
      transactionId: payment.transactionId,
      requestId: String(payment.requestId),
      status: 'PAID',
    };
  }

  await Payment.updateOne(
    { _id: payment._id, status: { $in: ['INITIATED', 'PENDING'] } },
    {
      $set: {
        status: outcome,
        gatewayStatus: outcome,
        gatewayResponse: gatewayPayload,
      },
    },
  );

  await CollectionRequest.updateOne(
    {
      _id: payment.requestId,
      paymentStatus: { $ne: 'PAID' },
    },
    { $set: { paymentStatus: 'FAILED' } },
  );

  return {
    transactionId: payment.transactionId,
    requestId: String(payment.requestId),
    status: outcome,
  };
};

export const getMyPayments = async (
  customerId: string,
  query: ListMyPaymentsQuery,
) => {
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const filter: Record<string, unknown> = { customerId: customerObjectId };
  if (query.status) {
    filter.status = query.status;
  }

  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit),
    Payment.countDocuments(filter),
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

export const getMyPaymentByTransactionId = async (
  customerId: string,
  transactionId: string,
): Promise<SafePaymentDTO> => {
  const customerObjectId = parseObjectId(customerId, 'customer ID');
  const payment = await Payment.findOne({ transactionId });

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
