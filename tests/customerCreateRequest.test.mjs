import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const {
  createCollectionRequestSchema,
  parseIdempotencyKeyHeader,
} = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/collectionRequest.validation.js',
    ),
  ).href
);

const { createCollectionRequestWithDeps } = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/collectionRequest.service.js',
    ),
  ).href
);

function futureDateString() {
  const date = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

function makeValidBody(overrides = {}) {
  return {
    wasteItems: [
      {
        categoryId: new mongoose.Types.ObjectId().toHexString(),
        estimatedWeight: 2.25,
      },
    ],
    pickupAddress: {
      addressDetails: 'House 15, Road 7, Dhanmondi',
      city: 'Dhaka',
      district: 'Dhaka',
      serviceAreaId: new mongoose.Types.ObjectId().toHexString(),
    },
    preferredPickupDate: futureDateString(),
    preferredPickupTime: '09:00 AM - 12:00 PM',
    ...overrides,
  };
}

function createSubmissionHarness({
  pricePerKg = 25,
  serviceAreaActive = true,
  categoriesActive = true,
  failOnPersist = false,
} = {}) {
  const locks = new Map();
  const createdRequests = [];
  const deletedImages = [];
  let seq = 0;

  const makeDeps = () => ({
    findActiveServiceArea: async (serviceAreaId) =>
      serviceAreaActive
        ? { _id: serviceAreaId, name: 'Dhanmondi' }
        : null,
    findActiveWasteCategories: async (categoryIds) =>
      categoriesActive
        ? categoryIds.map((id, idx) => ({
            _id: id,
            name: `Category-${idx + 1}`,
            image: 'https://cdn.example.com/cat.png',
            pricePerKg,
          }))
        : [],
    generateRequestNumber: async () => {
      seq += 1;
      return `WST-202612-${String(seq).padStart(4, '0')}`;
    },
    findRequestById: async (requestId) =>
      createdRequests.find((r) => String(r._id) === String(requestId)) ?? null,
    acquireLock: async ({ lockId, kind }) => {
      const existing = locks.get(lockId);
      if (existing) {
        if (existing.status === 'COMPLETED') {
          return { status: 'COMPLETED', requestId: existing.requestId };
        }
        return { status: 'IN_PROGRESS' };
      }
      locks.set(lockId, { status: 'IN_PROGRESS', kind, requestId: null });
      return { status: 'ACQUIRED', lockId };
    },
    completeLock: async ({ lockId, requestId }) => {
      const existing = locks.get(lockId);
      if (existing) {
        existing.status = 'COMPLETED';
        existing.requestId = requestId;
      }
    },
    releaseLock: async (lockId) => {
      const existing = locks.get(lockId);
      if (existing && existing.status === 'IN_PROGRESS') {
        locks.delete(lockId);
      }
    },
    createRequestAndHistory: async ({ requestPayload }) => {
      if (failOnPersist) {
        throw new Error('Simulated DB insert failure');
      }
      const created = {
        ...requestPayload,
        _id: new mongoose.Types.ObjectId(),
        actualTotalWeight: null,
        finalTotalFee: null,
        collectionProofImage: null,
        collectionNotes: null,
        collectionDate: null,
        rejectionReason: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      createdRequests.push(created);
      return created;
    },
    deleteImage: async (publicId) => {
      deletedImages.push(publicId);
    },
  });

  return {
    locks,
    createdRequests,
    deletedImages,
    makeDeps,
  };
}

test('createCollectionRequestSchema enforces weight step 0.01 and rejects injected pricing', () => {
  const valid = createCollectionRequestSchema.safeParse(makeValidBody());
  assert.equal(valid.success, true);

  for (const badWeight of [0, -2, 0.009, 1.234, 5000.01]) {
    const res = createCollectionRequestSchema.safeParse(
      makeValidBody({
        wasteItems: [
          {
            categoryId: new mongoose.Types.ObjectId().toHexString(),
            estimatedWeight: badWeight,
          },
        ],
      }),
    );
    assert.equal(res.success, false, `Expected weight ${badWeight} to fail`);
  }

  const injectedPrice = createCollectionRequestSchema.safeParse(
    makeValidBody({
      wasteItems: [
        {
          categoryId: new mongoose.Types.ObjectId().toHexString(),
          estimatedWeight: 2,
          pricePerKg: 0.01,
        },
      ],
    }),
  );
  assert.equal(injectedPrice.success, false);
});

test('createCollectionRequestSchema validates wasteImage and wasteImagePublicId pairing', () => {
  const validPair = createCollectionRequestSchema.safeParse(
    makeValidBody({
      wasteImage: 'https://res.cloudinary.com/demo/image/upload/v1/clean-bangla/waste-requests/abc.jpg',
      wasteImagePublicId: 'clean-bangla/waste-requests/abc',
    }),
  );
  assert.equal(validPair.success, true);

  const orphanPublicId = createCollectionRequestSchema.safeParse(
    makeValidBody({
      wasteImagePublicId: 'clean-bangla/waste-requests/abc',
    }),
  );
  assert.equal(orphanPublicId.success, false);

  const badPublicId = createCollectionRequestSchema.safeParse(
    makeValidBody({
      wasteImage: 'https://cdn.example.com/a.jpg',
      wasteImagePublicId: '../secret path',
    }),
  );
  assert.equal(badPublicId.success, false);

  const badProtocol = createCollectionRequestSchema.safeParse(
    makeValidBody({
      wasteImage: 'javascript:alert(1)',
    }),
  );
  assert.equal(badProtocol.success, false);
});

test('parseIdempotencyKeyHeader validates header format cleanly', () => {
  assert.equal(parseIdempotencyKeyHeader(undefined), undefined);
  assert.equal(parseIdempotencyKeyHeader('   '), undefined);
  assert.equal(
    parseIdempotencyKeyHeader(' 12345678-abcd-ef01 '),
    '12345678-abcd-ef01',
  );

  assert.throws(
    () => parseIdempotencyKeyHeader('short'),
    (err) => err.statusCode === 400,
  );
  assert.throws(
    () => parseIdempotencyKeyHeader('invalid space key'),
    (err) => err.statusCode === 400,
  );
});

test('calculates authoritative totals from DB prices and supports idempotent retry without deleting image', async () => {
  const customerId = new mongoose.Types.ObjectId().toHexString();
  const payload = makeValidBody({
    wasteItems: [
      {
        categoryId: new mongoose.Types.ObjectId().toHexString(),
        estimatedWeight: 1.25,
      },
      {
        categoryId: new mongoose.Types.ObjectId().toHexString(),
        estimatedWeight: 0.75,
      },
    ],
    wasteImage: 'https://res.cloudinary.com/demo/a.jpg',
    wasteImagePublicId: 'clean-bangla/waste-requests/a',
  });

  const harness = createSubmissionHarness({ pricePerKg: 30 });
  const first = await createCollectionRequestWithDeps(
    customerId,
    payload,
    { idempotencyKey: 'key-retry-12345678' },
    harness.makeDeps(),
  );

  assert.equal(first.estimatedTotalWeight, 2);
  assert.equal(first.estimatedTotalFee, 60);
  assert.equal(harness.createdRequests.length, 1);

  // Replaying exact Idempotency-Key returns same request cleanly without creating duplicate or deleting image
  const replay = await createCollectionRequestWithDeps(
    customerId,
    payload,
    { idempotencyKey: 'key-retry-12345678' },
    harness.makeDeps(),
  );

  assert.equal(replay.id, first.id);
  assert.equal(replay.requestNumber, first.requestNumber);
  assert.equal(harness.createdRequests.length, 1);
  assert.equal(harness.deletedImages.length, 0);
});

test('blocks concurrent duplicate requests (both with key and without key) without deleting winning image', async () => {
  const customerId = new mongoose.Types.ObjectId().toHexString();
  const payload = makeValidBody({
    wasteImage: 'https://res.cloudinary.com/demo/b.jpg',
    wasteImagePublicId: 'clean-bangla/waste-requests/b',
  });

  const harness = createSubmissionHarness();
  let releaseFirst;
  const gate = new Promise((r) => {
    releaseFirst = r;
  });

  const baseDeps = harness.makeDeps();
  let createCalls = 0;

  const firstCall = createCollectionRequestWithDeps(
    customerId,
    payload,
    { idempotencyKey: 'concurrent-key-1111' },
    {
      ...baseDeps,
      createRequestAndHistory: async (params) => {
        createCalls += 1;
        await gate;
        return baseDeps.createRequestAndHistory(params);
      },
    },
  );

  // Allow first call to enter createRequestAndHistory before firing concurrent calls
  await Promise.resolve();

  // Same key in flight -> 409
  await assert.rejects(
    () =>
      createCollectionRequestWithDeps(
        customerId,
        payload,
        { idempotencyKey: 'concurrent-key-1111' },
        baseDeps,
      ),
    (err) => err.statusCode === 409,
  );

  // Missing or different key for identical payload within window -> 409
  await assert.rejects(
    () =>
      createCollectionRequestWithDeps(customerId, payload, {}, baseDeps),
    (err) => err.statusCode === 409,
  );

  releaseFirst();
  const created = await firstCall;
  assert.equal(created.requestNumber, 'WST-202612-0001');
  assert.equal(createCalls, 1);
  assert.equal(harness.deletedImages.length, 0);
});

test('releases idempotency locks cleanly after failure so retry succeeds', async () => {
  const customerId = new mongoose.Types.ObjectId().toHexString();
  const payload = makeValidBody({
    wasteImage: 'https://res.cloudinary.com/demo/c.jpg',
    wasteImagePublicId: 'clean-bangla/waste-requests/c',
  });

  const failingHarness = createSubmissionHarness({ failOnPersist: true });
  await assert.rejects(
    () =>
      createCollectionRequestWithDeps(
        customerId,
        payload,
        { idempotencyKey: 'retry-after-fail-01' },
        failingHarness.makeDeps(),
      ),
    /Simulated DB insert failure/,
  );

  // Non-duplicate failure cleaned up orphan image and released in-progress locks
  assert.equal(failingHarness.deletedImages.length, 1);
  assert.equal(failingHarness.locks.size, 0);

  // Next attempt succeeds cleanly even using the same key
  const retryHarness = createSubmissionHarness({ failOnPersist: false });
  const retried = await createCollectionRequestWithDeps(
    customerId,
    payload,
    { idempotencyKey: 'retry-after-fail-01' },
    retryHarness.makeDeps(),
  );
  assert.equal(retried.requestNumber, 'WST-202612-0001');
  assert.equal(retryHarness.createdRequests.length, 1);
});
