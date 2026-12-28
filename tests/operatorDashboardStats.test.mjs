import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const loadDist = (relPath) =>
  import(pathToFileURL(path.join(backendRoot, relPath)).href);

const { default: AppError } = await loadDist('dist/errors/AppError.js');
const { getOperatorDashboardStatsWithDeps } = await loadDist(
  'dist/modules/collectionRequest/operatorCollectionRequest.service.js',
);

test('getOperatorDashboardStatsWithDeps computes collectedRequests and wasteCategoryDistribution accurately', async () => {
  const operatorId = new mongoose.Types.ObjectId().toHexString();

  const stats = await getOperatorDashboardStatsWithDeps(operatorId, {
    async aggregateStatusCounts(opObjId) {
      assert.equal(String(opObjId), operatorId);
      return [
        { _id: 'APPROVED', count: 2 },
        { _id: 'SCHEDULED', count: 3 },
        { _id: 'COLLECTED', count: 1 },
        { _id: 'AWAITING_PAYMENT', count: 2 },
        { _id: 'PAID', count: 1 },
        { _id: 'COMPLETED', count: 4 },
        { _id: 'CANCELLED', count: 1 },
      ];
    },
    async aggregateWeights() {
      return [
        {
          _id: null,
          totalCollectedWeight: 48.256,
          totalRecyclableWeight: 32.124,
          totalNonRecyclableWeight: 16.132,
        },
      ];
    },
    async countPaidAwaitingProcessing() {
      return 1;
    },
    async aggregateWasteCategories() {
      return [
        {
          _id: 'cat-plastic',
          categoryName: 'Plastic',
          collectedWeight: 26.555,
          recyclableWeight: 21.304,
          nonRecyclableWeight: 5.251,
          itemCount: 5,
        },
        {
          _id: 'cat-other',
          categoryName: '',
          collectedWeight: 12.1,
          recyclableWeight: 0,
          nonRecyclableWeight: 0,
          itemCount: 2,
        },
      ];
    },
  });

  assert.equal(stats.totalAssigned, 14);
  assert.equal(stats.approved, 2);
  assert.equal(stats.scheduled, 3);
  assert.equal(stats.collected, 1);
  // COLLECTED (1) + AWAITING_PAYMENT (2) + PAID (1) + COMPLETED (4)
  assert.equal(stats.collectedRequests, 8);
  assert.equal(stats.awaitingPayment, 2);
  assert.equal(stats.paidAwaitingProcessing, 1);
  assert.equal(stats.pendingRequests, 5);
  assert.equal(stats.completed, 4);
  assert.equal(stats.totalCollectedWeight, 48.26);
  assert.equal(stats.totalRecyclableWeight, 32.12);
  assert.equal(stats.totalNonRecyclableWeight, 16.13);

  assert.deepEqual(stats.wasteCategoryDistribution, [
    {
      categoryName: 'Plastic',
      collectedWeight: 26.56,
      recyclableWeight: 21.3,
      nonRecyclableWeight: 5.25,
      itemCount: 5,
    },
    {
      categoryName: 'Unknown Category',
      collectedWeight: 12.1,
      recyclableWeight: 0,
      nonRecyclableWeight: 0,
      itemCount: 2,
    },
  ]);
});

test('getOperatorDashboardStatsWithDeps handles empty datasets and rejects invalid operator ID', async () => {
  const operatorId = new mongoose.Types.ObjectId().toHexString();
  const emptyStats = await getOperatorDashboardStatsWithDeps(operatorId, {
    async aggregateStatusCounts() {
      return [];
    },
    async aggregateWeights() {
      return [];
    },
    async countPaidAwaitingProcessing() {
      return 0;
    },
    async aggregateWasteCategories() {
      return [];
    },
  });

  assert.equal(emptyStats.totalAssigned, 0);
  assert.equal(emptyStats.collectedRequests, 0);
  assert.deepEqual(emptyStats.wasteCategoryDistribution, []);

  await assert.rejects(
    () => getOperatorDashboardStatsWithDeps('not-an-object-id'),
    (err) => err instanceof AppError && err.statusCode === 400,
  );
});
