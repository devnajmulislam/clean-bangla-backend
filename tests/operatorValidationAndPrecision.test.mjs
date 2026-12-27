import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const {
  listOperatorRequestsQuerySchema,
  processRecyclingSchema,
  recordCollectionSchema,
} = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/operatorCollectionRequest.validation.js',
    ),
  ).href
);

const { calculateCollectionFinancials } = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/operatorCollectionRequest.service.js',
    ),
  ).href
);

test('listOperatorRequestsQuerySchema supports CANCELLED status, paymentStatus, and enforces max limit 50', () => {
  const valid = listOperatorRequestsQuerySchema.safeParse({
    requestStatus: 'CANCELLED',
    paymentStatus: 'UNPAID',
    search: 'WST-2026',
    page: '2',
    limit: '50',
    sortBy: 'preferredPickupDate',
    sortOrder: 'asc',
  });

  assert.equal(valid.success, true);
  assert.equal(valid.data.requestStatus, 'CANCELLED');
  assert.equal(valid.data.paymentStatus, 'UNPAID');
  assert.equal(valid.data.page, 2);
  assert.equal(valid.data.limit, 50);

  const overLimit = listOperatorRequestsQuerySchema.safeParse({ limit: '51' });
  assert.equal(overLimit.success, false);

  const invalidStatus = listOperatorRequestsQuerySchema.safeParse({
    paymentStatus: 'UNKNOWN',
  });
  assert.equal(invalidStatus.success, false);
});

test('recordCollectionSchema and processRecyclingSchema accept 0.01 step decimals and reject strict violations', () => {
  const catId = new mongoose.Types.ObjectId().toHexString();

  const validCollection = recordCollectionSchema.safeParse({
    wasteItems: [{ categoryId: catId, actualWeight: 3.75 }],
    collectionNotes: 'Weighed carefully',
  });
  assert.equal(validCollection.success, true);

  const overMaxWeight = recordCollectionSchema.safeParse({
    wasteItems: [{ categoryId: catId, actualWeight: 10000.01 }],
  });
  assert.equal(overMaxWeight.success, false);

  const clientInjectedPrice = recordCollectionSchema.safeParse({
    wasteItems: [{ categoryId: catId, actualWeight: 2.5, pricePerKg: 1 }],
  });
  assert.equal(clientInjectedPrice.success, false);

  const validProcess = processRecyclingSchema.safeParse({
    wasteItems: [
      {
        categoryId: catId,
        recyclableWeight: 2.25,
        nonRecyclableWeight: 1.5,
      },
    ],
  });
  assert.equal(validProcess.success, true);
});

test('calculateCollectionFinancials rounds weights and locked snapshot fees to 2 decimals', () => {
  const catA = new mongoose.Types.ObjectId();
  const catB = new mongoose.Types.ObjectId();

  const snapshots = [
    {
      categoryId: catA,
      categoryName: 'Plastic',
      categoryImage: 'https://example.com/a.png',
      estimatedWeight: 2,
      pricePerKg: 33.33,
      estimatedFee: 66.66,
      actualWeight: null,
      finalFee: null,
      recyclableWeight: null,
      nonRecyclableWeight: null,
      processingStatus: 'PENDING',
      processingNotes: null,
      recyclingCenter: null,
      processedAt: null,
      processedBy: null,
    },
    {
      categoryId: catB,
      categoryName: 'Glass',
      categoryImage: 'https://example.com/b.png',
      estimatedWeight: 1,
      pricePerKg: 15.5,
      estimatedFee: 15.5,
      actualWeight: null,
      finalFee: null,
      recyclableWeight: null,
      nonRecyclableWeight: null,
      processingStatus: 'PENDING',
      processingNotes: null,
      recyclingCenter: null,
      processedAt: null,
      processedBy: null,
    },
  ];

  const result = calculateCollectionFinancials(snapshots, [
    { categoryId: catA.toHexString(), actualWeight: 1.254 },
    { categoryId: catB.toHexString(), actualWeight: 2.75 },
  ]);

  assert.equal(result.updatedWasteItems[0].actualWeight, 1.25);
  assert.equal(result.updatedWasteItems[0].finalFee, 41.66); // 1.25 * 33.33 = 41.6625 -> 41.66
  assert.equal(result.updatedWasteItems[1].actualWeight, 2.75);
  assert.equal(result.updatedWasteItems[1].finalFee, 42.63); // 2.75 * 15.5 = 42.625 -> 42.63
  assert.equal(result.actualTotalWeight, 4);
  assert.equal(result.finalTotalFee, 84.29);
});
