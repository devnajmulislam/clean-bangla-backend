import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const {
  SANDBOX_GATEWAY_BASE_URL,
  interpretTransactionQuery,
  isValidTransactionId,
  resolveGatewayBaseUrl,
} = await import(
  pathToFileURL(
    path.join(backendRoot, 'dist/modules/payment/sslcommerz.gateway.js'),
  ).href
);

const {
  initiatePaymentWithDeps,
  verifyAndFinalizePaymentWithDeps,
  handlePaymentFailureOrCancelWithDeps,
} = await import(
  pathToFileURL(
    path.join(backendRoot, 'dist/modules/payment/payment.service.js'),
  ).href
);

test('Sandbox-only enforcement ignores live flags/urls in production and rejects untrusted overrides', () => {
  assert.equal(SANDBOX_GATEWAY_BASE_URL, 'https://sandbox.sslcommerz.com');

  assert.equal(
    resolveGatewayBaseUrl({
      nodeEnv: 'production',
      isLive: true,
      overrideUrl: 'https://securepay.sslcommerz.com',
    }),
    'https://sandbox.sslcommerz.com',
  );

  assert.equal(
    resolveGatewayBaseUrl({
      nodeEnv: 'production',
      overrideUrl: 'http://localhost:9000',
    }),
    'https://sandbox.sslcommerz.com',
  );

  assert.equal(
    resolveGatewayBaseUrl({
      nodeEnv: 'test',
      overrideUrl: 'https://securepay.sslcommerz.com',
    }),
    'https://sandbox.sslcommerz.com',
  );

  assert.equal(
    resolveGatewayBaseUrl({
      nodeEnv: 'test',
      overrideUrl: 'http://127.0.0.1:4099/custom-path',
    }),
    'http://127.0.0.1:4099',
  );

  assert.equal(
    isValidTransactionId('TXN-1735300000000-ABCD1234'),
    true,
  );
  assert.equal(isValidTransactionId('bad-tran-id'), false);
  assert.equal(isValidTransactionId(''), false);
});

test('interpretTransactionQuery parses valid, terminal, and ambiguous gateway responses strictly', () => {
  const tranId = 'TXN-1735300000000-ABCD1234';

  assert.deepEqual(
    interpretTransactionQuery(tranId, {
      APIConnect: 'DONE',
      element: [{ tran_id: tranId, status: 'VALIDATED', val_id: 'VAL-123' }],
    }),
    { kind: 'PAID_CANDIDATE', valId: 'VAL-123' },
  );

  assert.deepEqual(
    interpretTransactionQuery(tranId, {
      APIConnect: 'DONE',
      element: [{ tran_id: tranId, status: 'CANCELLED' }],
    }),
    { kind: 'TERMINAL', status: 'CANCELLED', gatewayStatus: 'CANCELLED' },
  );

  assert.deepEqual(
    interpretTransactionQuery(tranId, {
      APIConnect: 'DONE',
      element: [{ tran_id: tranId, status: 'FAILED' }],
    }),
    { kind: 'TERMINAL', status: 'FAILED', gatewayStatus: 'FAILED' },
  );

  assert.equal(
    interpretTransactionQuery(tranId, {
      APIConnect: 'DONE',
      element: [{ tran_id: tranId, status: 'UNATTEMPTED' }],
    }).kind,
    'UNKNOWN',
  );

  assert.equal(
    interpretTransactionQuery(tranId, {
      APIConnect: 'FAILED',
      element: [{ tran_id: tranId, status: 'VALID', val_id: 'VAL-123' }],
    }).kind,
    'UNKNOWN',
  );
});

test('initiatePaymentWithDeps enforces ownership, status, minimum fee, atomic lock, and error rollback', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const reqId = new mongoose.Types.ObjectId();

  // Wrong customer -> 403
  await assert.rejects(
    () =>
      initiatePaymentWithDeps(String(otherId), String(reqId), {
        findRequestById: async () => ({
          _id: reqId,
          customerId: ownerId,
          requestNumber: 'WST-1',
          requestStatus: 'AWAITING_PAYMENT',
          paymentStatus: 'UNPAID',
          finalTotalFee: 100,
          pickupAddress: { addressDetails: 'Road 1', city: 'Dhaka' },
        }),
      }),
    (err) => err.statusCode === 403,
  );

  // Wrong requestStatus -> 400
  await assert.rejects(
    () =>
      initiatePaymentWithDeps(String(ownerId), String(reqId), {
        findRequestById: async () => ({
          _id: reqId,
          customerId: ownerId,
          requestNumber: 'WST-1',
          requestStatus: 'SCHEDULED',
          paymentStatus: 'UNPAID',
          finalTotalFee: null,
          pickupAddress: { addressDetails: 'Road 1', city: 'Dhaka' },
        }),
      }),
    (err) => err.statusCode === 400,
  );

  // Below SSLCOMMERZ 10 BDT minimum -> 400
  await assert.rejects(
    () =>
      initiatePaymentWithDeps(String(ownerId), String(reqId), {
        findRequestById: async () => ({
          _id: reqId,
          customerId: ownerId,
          requestNumber: 'WST-1',
          requestStatus: 'AWAITING_PAYMENT',
          paymentStatus: 'UNPAID',
          finalTotalFee: 9.5,
          pickupAddress: { addressDetails: 'Road 1', city: 'Dhaka' },
        }),
      }),
    (err) => err.statusCode === 400 && /minimum/i.test(err.message),
  );

  // Pending attempt blocked -> 409
  await assert.rejects(
    () =>
      initiatePaymentWithDeps(String(ownerId), String(reqId), {
        findRequestById: async () => ({
          _id: reqId,
          customerId: ownerId,
          requestNumber: 'WST-1',
          requestStatus: 'AWAITING_PAYMENT',
          paymentStatus: 'PENDING',
          finalTotalFee: 100,
          pickupAddress: { addressDetails: 'Road 1', city: 'Dhaka' },
        }),
        settlePendingBeforeRetry: async () => 'BLOCKED',
      }),
    (err) => err.statusCode === 409,
  );

  // Concurrent lock failure -> 409
  await assert.rejects(
    () =>
      initiatePaymentWithDeps(String(ownerId), String(reqId), {
        findRequestById: async () => ({
          _id: reqId,
          customerId: ownerId,
          requestNumber: 'WST-1',
          requestStatus: 'AWAITING_PAYMENT',
          paymentStatus: 'UNPAID',
          finalTotalFee: 100,
          pickupAddress: { addressDetails: 'Road 1', city: 'Dhaka' },
        }),
        lockRequestForPayment: async () => null,
        findCurrentRequestStatus: async () => ({
          paymentStatus: 'PENDING',
          requestStatus: 'AWAITING_PAYMENT',
        }),
      }),
    (err) => err.statusCode === 409,
  );

  // Gateway error -> marks payment FAILED and rolls back lock to FAILED
  let markedInitFailed = false;
  let rolledBackStatus = null;
  await assert.rejects(
    () =>
      initiatePaymentWithDeps(String(ownerId), String(reqId), {
        findRequestById: async () => ({
          _id: reqId,
          customerId: ownerId,
          requestNumber: 'WST-1',
          requestStatus: 'AWAITING_PAYMENT',
          paymentStatus: 'UNPAID',
          finalTotalFee: 150,
          pickupAddress: { addressDetails: 'Road 1', city: 'Dhaka' },
        }),
        lockRequestForPayment: async () => ({ paymentStatus: 'UNPAID' }),
        findCustomerSummary: async () => ({
          name: 'Customer',
          email: 'c@example.com',
          phone: '01711000000',
        }),
        createPendingPayment: async ({ transactionId, amount }) => ({
          _id: new mongoose.Types.ObjectId(),
          transactionId,
          amount,
          currency: 'BDT',
        }),
        createGatewaySession: async () => {
          throw new Error('Gateway down');
        },
        markPaymentInitFailed: async () => {
          markedInitFailed = true;
        },
        rollbackRequestLock: async ({ nextPaymentStatus }) => {
          rolledBackStatus = nextPaymentStatus;
        },
        backendUrl: 'https://clean-bangla-backend.vercel.app',
      }),
    /Gateway down/,
  );

  assert.equal(markedInitFailed, true);
  assert.equal(rolledBackStatus, 'FAILED');
});

test('verifyAndFinalizePaymentWithDeps rejects mismatches/forgeries, replays PAID safely, and finalizes valid callbacks', async () => {
  const tranId = 'TXN-1735300000000-ABCD1234';
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const paymentObj = {
    _id: new mongoose.Types.ObjectId(),
    transactionId: tranId,
    requestId,
    customerId,
    amount: 200,
    currency: 'BDT',
    status: 'PENDING',
  };

  // Amount mismatch on gateway validation -> marks FAILED mismatch + throws 400
  let mismatchMarked = false;
  await assert.rejects(
    () =>
      verifyAndFinalizePaymentWithDeps(tranId, 'VAL-1', {}, {
        findPaymentByTranId: async () => paymentObj,
        validateTransaction: async () => ({
          status: 'VALIDATED',
          tran_id: tranId,
          amount: '150.00',
          currency_type: 'BDT',
        }),
        markValidationMismatch: async () => {
          mismatchMarked = true;
        },
      }),
    (err) => err.statusCode === 400,
  );
  assert.equal(mismatchMarked, true);

  // Foreign tran_id or invalid status -> throws 400 WITHOUT altering mismatch state
  let untouchedMismatch = false;
  await assert.rejects(
    () =>
      verifyAndFinalizePaymentWithDeps(tranId, 'VAL-FORGED', {}, {
        findPaymentByTranId: async () => paymentObj,
        validateTransaction: async () => ({
          status: 'VALID',
          tran_id: 'TXN-9999999999999-FFFFFFFF',
          amount: '200.00',
          currency_type: 'BDT',
        }),
        markValidationMismatch: async () => {
          untouchedMismatch = true;
        },
      }),
    (err) => err.statusCode === 400,
  );
  assert.equal(untouchedMismatch, false);

  // Already PAID -> ALREADY_PAID without calling gateway or sending notifications
  let gatewayHit = false;
  const replay = await verifyAndFinalizePaymentWithDeps(tranId, 'VAL-1', {}, {
    findPaymentByTranId: async () => ({ ...paymentObj, status: 'PAID' }),
    validateTransaction: async () => {
      gatewayHit = true;
      return { status: 'VALIDATED' };
    },
  });
  assert.equal(replay.status, 'ALREADY_PAID');
  assert.equal(gatewayHit, false);

  // Valid verified payment -> transitions PAID and notifies Customer & Operator once
  const notifications = [];
  const paidResult = await verifyAndFinalizePaymentWithDeps(
    tranId,
    'VAL-VALID',
    { status: 'VALID' },
    {
      findPaymentByTranId: async () => paymentObj,
      validateTransaction: async () => ({
        status: 'VALIDATED',
        tran_id: tranId,
        amount: '200.00',
        currency_type: 'BDT',
        bank_tran_id: 'BANK-777',
        card_type: 'BKASH-BKash',
      }),
      finalizePaidTransaction: async () => ({
        _id: requestId,
        customerId,
        assignedOperatorId: operatorId,
        requestNumber: 'WST-202612-0099',
      }),
      sendNotification: async (input) => {
        notifications.push(input);
      },
    },
  );

  assert.equal(paidResult.status, 'PAID');
  assert.equal(notifications.length, 2);
  assert.equal(String(notifications[0].userId), String(customerId));
  assert.equal(String(notifications[1].userId), String(operatorId));
});

test('handlePaymentFailureOrCancelWithDeps never downgrades PAID and preserves PENDING when gateway is ambiguous', async () => {
  const tranId = 'TXN-1735300000000-ABCD1234';
  const reqId = new mongoose.Types.ObjectId();
  const payId = new mongoose.Types.ObjectId();

  let reconciledCalled = false;
  const paidRes = await handlePaymentFailureOrCancelWithDeps(tranId, {
    findPaymentByTranId: async () => ({
      _id: payId,
      transactionId: tranId,
      requestId: reqId,
      status: 'PAID',
    }),
    reconcileWithGateway: async () => {
      reconciledCalled = true;
      return 'FAILED';
    },
  });
  assert.equal(paidRes.status, 'PAID');
  assert.equal(reconciledCalled, false);

  const ambiguousRes = await handlePaymentFailureOrCancelWithDeps(tranId, {
    findPaymentByTranId: async () => ({
      _id: payId,
      transactionId: tranId,
      requestId: reqId,
      status: 'PENDING',
    }),
    reconcileWithGateway: async () => 'UNKNOWN',
    findPaymentById: async () => ({ status: 'PENDING' }),
  });
  assert.equal(ambiguousRes.status, 'PENDING');

  const confirmedCancelRes = await handlePaymentFailureOrCancelWithDeps(
    tranId,
    {
      findPaymentByTranId: async () => ({
        _id: payId,
        transactionId: tranId,
        requestId: reqId,
        status: 'PENDING',
      }),
      reconcileWithGateway: async () => 'CANCELLED',
      findPaymentById: async () => ({ status: 'CANCELLED' }),
    },
  );
  assert.equal(confirmedCancelRes.status, 'CANCELLED');
});
