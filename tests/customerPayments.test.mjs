import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const { listMyPaymentsQuerySchema } = await import(
  pathToFileURL(
    path.join(backendRoot, 'dist/modules/payment/payment.validation.js'),
  ).href
);

const {
  getMyPaymentsWithDeps,
  getMyPaymentByTransactionIdWithDeps,
} = await import(
  pathToFileURL(
    path.join(backendRoot, 'dist/modules/payment/payment.service.js'),
  ).href
);

function makePaymentDoc({
  customerId = new mongoose.Types.ObjectId(),
  transactionId = 'TXN-1735300000000-ABCD1234',
  status = 'PAID',
  overrides = {},
} = {}) {
  const now = new Date('2026-12-27T12:00:00.000Z');
  return {
    _id: new mongoose.Types.ObjectId(),
    transactionId,
    requestId: new mongoose.Types.ObjectId(),
    requestNumber: 'WST-202612-0042',
    customerId,
    amount: 240.5,
    currency: 'BDT',
    status,
    gateway: 'SSLCOMMERZ',
    sessionKey: 'INTERNAL_SESSION_SECRET_KEY',
    valId: 'INTERNAL_VAL_ID_SECRET',
    bankTranId: '241227000123',
    cardType: 'BKASH-BKash',
    gatewayStatus: 'VALIDATED',
    gatewayResponse: {
      callback: { store_passwd: 'SECRET_PASSWORD' },
      validation: {
        status: 'VALIDATED',
        card_brand: 'MOBILEBANKING',
        card_issuer: 'bKash Mobile Banking',
      },
    },
    paidAt: now,
    createdAt: new Date('2026-12-27T11:55:00.000Z'),
    updatedAt: now,
    ...overrides,
  };
}

test('listMyPaymentsQuerySchema accepts INITIATED and enforces pagination limits', () => {
  for (const status of ['INITIATED', 'PENDING', 'PAID', 'FAILED', 'CANCELLED']) {
    const parsed = listMyPaymentsQuerySchema.safeParse({
      status,
      page: '2',
      limit: '25',
    });
    assert.equal(parsed.success, true, `Expected ${status} to validate`);
    assert.equal(parsed.data.status, status);
    assert.equal(parsed.data.page, 2);
    assert.equal(parsed.data.limit, 25);
  }

  assert.equal(
    listMyPaymentsQuerySchema.safeParse({ status: 'UNKNOWN' }).success,
    false,
  );
  assert.equal(
    listMyPaymentsQuerySchema.safeParse({ limit: '51' }).success,
    false,
  );
});

test('getMyPaymentsWithDeps maps paymentMethod/cardType/paidAt and strips internal gateway secrets', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const paidDoc = makePaymentDoc({ customerId, status: 'PAID' });
  const initiatedDoc = makePaymentDoc({
    customerId,
    transactionId: 'TXN-1735300000001-12345678',
    status: 'INITIATED',
    overrides: {
      bankTranId: '   ',
      cardType: '',
      gatewayResponse: null,
      paidAt: null,
    },
  });

  let capturedFilter = null;
  let capturedSkip = null;
  let capturedLimit = null;

  const result = await getMyPaymentsWithDeps(
    String(customerId),
    { status: 'INITIATED', page: 2, limit: 10 },
    {
      findPayments: async ({ filter, skip, limit }) => {
        capturedFilter = filter;
        capturedSkip = skip;
        capturedLimit = limit;
        return [paidDoc, initiatedDoc];
      },
      countPayments: async () => 12,
    },
  );

  assert.equal(String(capturedFilter.customerId), String(customerId));
  assert.equal(capturedFilter.status, 'INITIATED');
  assert.equal(capturedSkip, 10);
  assert.equal(capturedLimit, 10);

  assert.equal(result.meta.total, 12);
  assert.equal(result.meta.totalPages, 2);

  const [paidDto, initiatedDto] = result.data;
  assert.equal(paidDto.paymentMethod, 'MOBILEBANKING');
  assert.equal(paidDto.cardType, 'BKASH-BKash');
  assert.equal(paidDto.bankTranId, '241227000123');
  assert.equal(
    new Date(paidDto.paidAt).toISOString(),
    '2026-12-27T12:00:00.000Z',
  );

  // Missing/blank optional fields normalize to null
  assert.equal(initiatedDto.paymentMethod, null);
  assert.equal(initiatedDto.cardType, null);
  assert.equal(initiatedDto.bankTranId, null);
  assert.equal(initiatedDto.paidAt, null);

  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('INTERNAL_SESSION_SECRET_KEY'), false);
  assert.equal(serialized.includes('INTERNAL_VAL_ID_SECRET'), false);
  assert.equal(serialized.includes('SECRET_PASSWORD'), false);
  assert.equal(serialized.includes('gatewayResponse'), false);
});

test('getMyPaymentByTransactionIdWithDeps enforces ownership and falls back cleanly on cardType method', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const otherCustomerId = new mongoose.Types.ObjectId();
  const paymentDoc = makePaymentDoc({
    customerId: ownerId,
    overrides: {
      cardType: 'VISA-Dutch Bangla',
      gatewayResponse: null,
    },
  });

  const ownerRes = await getMyPaymentByTransactionIdWithDeps(
    String(ownerId),
    `  ${paymentDoc.transactionId}  `,
    {
      findPaymentByTransactionId: async () => paymentDoc,
    },
  );
  assert.equal(ownerRes.paymentMethod, 'VISA');
  assert.equal(ownerRes.cardType, 'VISA-Dutch Bangla');
  assert.equal(
    JSON.stringify(ownerRes).includes('INTERNAL_SESSION_SECRET_KEY'),
    false,
  );

  await assert.rejects(
    () =>
      getMyPaymentByTransactionIdWithDeps(
        String(otherCustomerId),
        paymentDoc.transactionId,
        { findPaymentByTransactionId: async () => paymentDoc },
      ),
    (err) => err.statusCode === 403,
  );

  await assert.rejects(
    () =>
      getMyPaymentByTransactionIdWithDeps(
        String(ownerId),
        'TXN-9999999999999-00000000',
        { findPaymentByTransactionId: async () => null },
      ),
    (err) => err.statusCode === 404,
  );

  await assert.rejects(
    () => getMyPaymentByTransactionIdWithDeps('bad-id', paymentDoc.transactionId),
    (err) => err.statusCode === 400,
  );

  await assert.rejects(
    () => getMyPaymentByTransactionIdWithDeps(String(ownerId), '   '),
    (err) => err.statusCode === 400,
  );
});
