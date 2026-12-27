import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const { getMyRequestByIdWithDeps, cancelMyRequestWithDeps } = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/collectionRequest.service.js',
    ),
  ).href
);

function createBaseRequest({
  customerId = new mongoose.Types.ObjectId(),
  assignedOperatorId = null,
  requestStatus = 'REQUESTED',
  paymentStatus = 'UNPAID',
  overrides = {},
} = {}) {
  const categoryId = new mongoose.Types.ObjectId();
  const serviceAreaId = new mongoose.Types.ObjectId();
  const now = new Date('2026-12-27T10:00:00.000Z');

  return {
    _id: new mongoose.Types.ObjectId(),
    requestNumber: 'WST-202612-0123',
    customerId,
    assignedOperatorId,
    wasteItems: [
      {
        categoryId,
        categoryName: 'Plastic',
        categoryImage: 'https://example.com/plastic.png',
        estimatedWeight: 5,
        pricePerKg: 20,
        estimatedFee: 100,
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
    ],
    pickupAddress: {
      addressDetails: 'House 42, Road 9, Mirpur DOHS',
      city: 'Dhaka',
      district: 'Dhaka',
      serviceAreaId,
      serviceAreaName: 'Mirpur',
    },
    preferredPickupDate: new Date('2026-12-29T00:00:00.000Z'),
    preferredPickupTime: '09:00 AM - 12:00 PM',
    specialInstructions: null,
    description: null,
    wasteImage: null,
    estimatedTotalWeight: 5,
    estimatedTotalFee: 100,
    actualTotalWeight: null,
    finalTotalFee: null,
    collectionProofImage: null,
    collectionNotes: null,
    collectionDate: null,
    rejectionReason: null,
    requestStatus,
    paymentStatus,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('maps full collection fields and strips sensitive Operator fields', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const collectionDate = new Date('2026-12-28T11:30:00.000Z');

  const doc = createBaseRequest({
    customerId,
    assignedOperatorId: operatorId,
    requestStatus: 'COMPLETED',
    paymentStatus: 'PAID',
    overrides: {
      actualTotalWeight: 6.5,
      finalTotalFee: 130,
      collectionNotes: '  Collected two sorted bags cleanly.  ',
      collectionProofImage: '  https://cdn.example.com/proof-1.jpg  ',
      collectionDate,
      wasteItems: [
        {
          categoryId: new mongoose.Types.ObjectId(),
          categoryName: 'Plastic',
          categoryImage: 'https://example.com/plastic.png',
          estimatedWeight: 5,
          pricePerKg: 20,
          estimatedFee: 100,
          actualWeight: 6.5,
          finalFee: 130,
          recyclableWeight: 5.5,
          nonRecyclableWeight: 1,
          processingStatus: 'PROCESSED',
          processingNotes: 'Clean HDPE',
          recyclingCenter: 'Mirpur MRF',
          processedAt: new Date('2026-12-28T15:00:00.000Z'),
          processedBy: operatorId,
        },
      ],
    },
  });

  const history = [
    {
      id: String(new mongoose.Types.ObjectId()),
      requestId: String(doc._id),
      status: 'COMPLETED',
      changedBy: String(operatorId),
      changedByRole: 'OPERATOR',
      location: null,
      note: 'All categories recycled',
      createdAt: new Date('2026-12-28T15:00:00.000Z'),
    },
  ];

  const details = await getMyRequestByIdWithDeps(
    String(customerId),
    String(doc._id),
    {
      findRequestById: async () => doc,
      findOperatorById: async (id) => {
        assert.equal(String(id), String(operatorId));
        return {
          _id: operatorId,
          name: '  Tariq Hasan  ',
          phone: ' +8801711000000 ',
          email: 'operator-private@cleanbangla.example',
          password: 'scrypt$should_never_leak',
          role: 'OPERATOR',
          isActive: true,
          internalToken: 'secret-token',
        };
      },
      getHistory: async () => history,
    },
  );

  assert.deepEqual(details.assignedOperator, {
    id: String(operatorId),
    name: 'Tariq Hasan',
    phone: '+8801711000000',
  });
  assert.deepEqual(Object.keys(details.assignedOperator).sort(), [
    'id',
    'name',
    'phone',
  ]);
  assert.equal(details.actualTotalWeight, 6.5);
  assert.equal(details.finalTotalFee, 130);
  assert.equal(
    details.collectionNotes,
    'Collected two sorted bags cleanly.',
  );
  assert.equal(
    details.collectionProofImage,
    'https://cdn.example.com/proof-1.jpg',
  );
  assert.equal(
    new Date(details.collectionDate).toISOString(),
    collectionDate.toISOString(),
  );
  assert.equal(details.wasteItems[0].actualWeight, 6.5);
  assert.equal(details.wasteItems[0].finalFee, 130);
  assert.equal(details.statusHistory.length, 1);

  const serialized = JSON.stringify(details);
  assert.equal(serialized.includes('operator-private@cleanbangla.example'), false);
  assert.equal(serialized.includes('scrypt$should_never_leak'), false);
  assert.equal(serialized.includes('secret-token'), false);
});

test('handles missing and whitespace optional fields cleanly without inventing zeros', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const doc = createBaseRequest({
    customerId,
    assignedOperatorId: null,
    requestStatus: 'REQUESTED',
    overrides: {
      actualTotalWeight: undefined,
      finalTotalFee: null,
      collectionProofImage: '   ',
      collectionNotes: '',
      collectionDate: undefined,
      rejectionReason: '   ',
      specialInstructions: '  ',
      description: '',
      wasteImage: ' ',
    },
  });

  let operatorLookupCalled = false;
  const details = await getMyRequestByIdWithDeps(
    String(customerId),
    String(doc._id),
    {
      findRequestById: async () => doc,
      findOperatorById: async () => {
        operatorLookupCalled = true;
        return null;
      },
      getHistory: async () => [],
    },
  );

  assert.equal(operatorLookupCalled, false);
  assert.equal(details.assignedOperatorId, null);
  assert.equal(details.assignedOperator, null);
  assert.equal(details.actualTotalWeight, null);
  assert.equal(details.finalTotalFee, null);
  assert.equal(details.collectionProofImage, null);
  assert.equal(details.collectionNotes, null);
  assert.equal(details.collectionDate, null);
  assert.equal(details.rejectionReason, null);
  assert.equal(details.specialInstructions, null);
  assert.equal(details.description, null);
  assert.equal(details.wasteImage, null);
});

test('maps rejectionReason for REJECTED requests and nullable operator phone', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();

  const rejectedDoc = createBaseRequest({
    customerId,
    assignedOperatorId: null,
    requestStatus: 'REJECTED',
    overrides: {
      rejectionReason: '  Pickup address is outside covered lane.  ',
    },
  });

  const rejectedDetails = await getMyRequestByIdWithDeps(
    String(customerId),
    String(rejectedDoc._id),
    {
      findRequestById: async () => rejectedDoc,
      getHistory: async () => [],
    },
  );
  assert.equal(
    rejectedDetails.rejectionReason,
    'Pickup address is outside covered lane.',
  );
  assert.equal(rejectedDetails.assignedOperator, null);

  const assignedNoPhoneDoc = createBaseRequest({
    customerId,
    assignedOperatorId: operatorId,
    requestStatus: 'APPROVED',
  });

  const noPhoneDetails = await getMyRequestByIdWithDeps(
    String(customerId),
    String(assignedNoPhoneDoc._id),
    {
      findRequestById: async () => assignedNoPhoneDoc,
      findOperatorById: async () => ({
        _id: operatorId,
        name: 'Rafiq Ahmed',
        phone: '   ',
      }),
      getHistory: async () => [],
    },
  );
  assert.deepEqual(noPhoneDetails.assignedOperator, {
    id: String(operatorId),
    name: 'Rafiq Ahmed',
    phone: null,
  });
});

test('enforces ownership protection before loading operator or history details', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const otherCustomerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = createBaseRequest({
    customerId: ownerId,
    assignedOperatorId: operatorId,
    requestStatus: 'SCHEDULED',
  });

  let operatorLookupCalled = false;
  let historyLookupCalled = false;

  await assert.rejects(
    () =>
      getMyRequestByIdWithDeps(String(otherCustomerId), String(doc._id), {
        findRequestById: async () => doc,
        findOperatorById: async () => {
          operatorLookupCalled = true;
          return null;
        },
        getHistory: async () => {
          historyLookupCalled = true;
          return [];
        },
      }),
    (err) => err.statusCode === 403,
  );

  assert.equal(operatorLookupCalled, false);
  assert.equal(historyLookupCalled, false);

  await assert.rejects(
    () =>
      getMyRequestByIdWithDeps(String(ownerId), String(new mongoose.Types.ObjectId()), {
        findRequestById: async () => null,
        findOperatorById: async () => {
          operatorLookupCalled = true;
          return null;
        },
        getHistory: async () => [],
      }),
    (err) => err.statusCode === 404,
  );
  assert.equal(operatorLookupCalled, false);

  await assert.rejects(
    () => getMyRequestByIdWithDeps(String(ownerId), 'not-an-object-id'),
    (err) => err.statusCode === 400,
  );
});

test('handles unavailable Operator record gracefully without failing request', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const missingOperatorId = new mongoose.Types.ObjectId();
  const doc = createBaseRequest({
    customerId,
    assignedOperatorId: missingOperatorId,
    requestStatus: 'SCHEDULED',
  });

  const missingUserDetails = await getMyRequestByIdWithDeps(
    String(customerId),
    String(doc._id),
    {
      findRequestById: async () => doc,
      findOperatorById: async () => null,
      getHistory: async () => [],
    },
  );
  assert.equal(missingUserDetails.assignedOperatorId, String(missingOperatorId));
  assert.equal(missingUserDetails.assignedOperator, null);

  const blankUserDetails = await getMyRequestByIdWithDeps(
    String(customerId),
    String(doc._id),
    {
      findRequestById: async () => doc,
      findOperatorById: async () => ({
        _id: missingOperatorId,
        name: '   ',
        phone: null,
      }),
      getHistory: async () => [],
    },
  );
  assert.equal(blankUserDetails.assignedOperator, null);
});

test('cancelMyRequestWithDeps also includes safe assignedOperator summary', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  let currentDoc = createBaseRequest({
    customerId,
    assignedOperatorId: operatorId,
    requestStatus: 'APPROVED',
  });

  const res = await cancelMyRequestWithDeps(
    String(customerId),
    String(currentDoc._id),
    'Need another day',
    {
      findRequestById: async () => currentDoc,
      cancelIfEligible: async () => {
        const previous = { ...currentDoc };
        currentDoc = { ...currentDoc, requestStatus: 'CANCELLED' };
        return previous;
      },
      recordCancelledHistory: async () => {},
      sendNotification: async () => {},
      findOperatorById: async () => ({
        _id: operatorId,
        name: 'Salma Begum',
        phone: '+8801800000001',
        email: 'salma@internal.test',
      }),
      startSession: async () => ({
        withTransaction: async (fn) => fn(),
        endSession: async () => {},
      }),
      getHistory: async () => [],
    },
  );

  assert.equal(res.requestStatus, 'CANCELLED');
  assert.deepEqual(res.assignedOperator, {
    id: String(operatorId),
    name: 'Salma Begum',
    phone: '+8801800000001',
  });
});
