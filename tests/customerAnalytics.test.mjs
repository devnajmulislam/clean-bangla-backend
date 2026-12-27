import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const { getCustomerAnalyticsWithDeps } = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/analytics.service.js',
    ),
  ).href
);

test('getCustomerAnalyticsWithDeps computes pendingRequests, scheduledPickups, totalAmountPaid, and all statuses accurately', async () => {
  const customerId = new mongoose.Types.ObjectId().toHexString();
  let capturedWeightCustomerId = null;
  let capturedPaymentCustomerId = null;

  const res = await getCustomerAnalyticsWithDeps(customerId, {
    aggregateRequestStatuses: async () => [
      { _id: 'REQUESTED', count: 2 },
      { _id: 'APPROVED', count: 1 },
      { _id: 'SCHEDULED', count: 3 },
      { _id: 'AWAITING_PAYMENT', count: 1 },
      { _id: 'COMPLETED', count: 4 },
      { _id: 'CANCELLED', count: 1 },
    ],
    aggregateCollectedWeight: async (cid) => {
      capturedWeightCustomerId = String(cid);
      return 27.345;
    },
    countPendingPayments: async () => 1,
    aggregatePaidAmount: async (cid) => {
      capturedPaymentCustomerId = String(cid);
      return 1540.666;
    },
  });

  assert.equal(capturedWeightCustomerId, customerId);
  assert.equal(capturedPaymentCustomerId, customerId);
  assert.equal(res.totalRequests, 12);
  assert.equal(res.pendingRequests, 3);
  assert.equal(res.scheduledPickups, 3);
  assert.equal(res.completedRequests, 4);
  assert.equal(res.pendingPaymentCount, 1);
  assert.equal(res.totalAmountPaid, 1540.67);
  assert.equal(res.totalCollectedWeight, 27.35);
  assert.equal(res.requestsByStatus.length, 9);
});

test('getCustomerAnalyticsWithDeps handles empty customer history and rejects invalid customerId', async () => {
  const customerId = new mongoose.Types.ObjectId().toHexString();
  const empty = await getCustomerAnalyticsWithDeps(customerId, {
    aggregateRequestStatuses: async () => [],
    aggregateCollectedWeight: async () => 0,
    countPendingPayments: async () => 0,
    aggregatePaidAmount: async () => 0,
  });

  assert.equal(empty.totalRequests, 0);
  assert.equal(empty.pendingRequests, 0);
  assert.equal(empty.scheduledPickups, 0);
  assert.equal(empty.completedRequests, 0);
  assert.equal(empty.pendingPaymentCount, 0);
  assert.equal(empty.totalAmountPaid, 0);
  assert.equal(empty.totalCollectedWeight, 0);

  await assert.rejects(
    () => getCustomerAnalyticsWithDeps('invalid-object-id'),
    (err) => err.statusCode === 400,
  );
});
