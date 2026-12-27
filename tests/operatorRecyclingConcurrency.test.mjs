import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const { processRecyclingWithDeps } = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/operatorCollectionRequest.service.js',
    ),
  ).href
);

function cloneDoc(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof mongoose.Types.ObjectId) {
    return new mongoose.Types.ObjectId(value.toHexString());
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneDoc(item));
  }
  const cloned = {};
  for (const [k, v] of Object.entries(value)) {
    cloned[k] = cloneDoc(v);
  }
  return cloned;
}

function idsEqual(left, right) {
  const toIdStr = (v) =>
    v && typeof v === 'object' && typeof v.toHexString === 'function'
      ? v.toHexString()
      : String(v);
  return toIdStr(left) === toIdStr(right);
}

function getPathValue(obj, segments) {
  let curr = obj;
  for (const seg of segments) {
    if (curr === null || curr === undefined) return undefined;
    curr = curr[seg];
  }
  return curr;
}

function matchesElemCriteria(element, criteria) {
  return Object.entries(criteria).every(([key, expected]) => {
    if (
      expected &&
      typeof expected === 'object' &&
      !Array.isArray(expected) &&
      '$ne' in expected
    ) {
      return !idsEqual(element[key], expected.$ne);
    }
    if (expected instanceof mongoose.Types.ObjectId) {
      return idsEqual(element[key], expected);
    }
    return element[key] === expected;
  });
}

function matchesFilter(doc, filter) {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$and') {
      if (!expected.every((clause) => matchesFilter(doc, clause))) {
        return false;
      }
      continue;
    }

    if (key === 'wasteItems' && expected && typeof expected === 'object') {
      if ('$elemMatch' in expected) {
        const hit = doc.wasteItems.some((el) =>
          matchesElemCriteria(el, expected.$elemMatch),
        );
        if (!hit) return false;
        continue;
      }
      if ('$not' in expected && expected.$not && '$elemMatch' in expected.$not) {
        const anyMismatch = doc.wasteItems.some((el) =>
          matchesElemCriteria(el, expected.$not.$elemMatch),
        );
        if (anyMismatch) return false;
        continue;
      }
    }

    if (expected instanceof mongoose.Types.ObjectId) {
      if (!idsEqual(doc[key], expected)) return false;
      continue;
    }

    if (doc[key] !== expected) return false;
  }

  return true;
}

function createArrayFilterTranslator(arrayFilters) {
  const byAlias = new Map();
  for (const af of arrayFilters ?? []) {
    const entries = Object.entries(af);
    const firstKey = entries[0]?.[0];
    if (!firstKey) continue;
    const alias = firstKey.split('.')[0];
    const criteria = {};
    for (const [fullKey, val] of entries) {
      const fieldName = fullKey.slice(alias.length + 1);
      criteria[fieldName] = val;
    }
    byAlias.set(alias, criteria);
  }
  return byAlias;
}

function applySetWithArrayFilters(doc, setFields, arrayFilters) {
  const next = cloneDoc(doc);
  const aliasCriteria = createArrayFilterTranslator(arrayFilters);
  // Real MongoDB evaluates arrayFilters against the pre-update element state
  // before applying any $set field mutations to those matched elements.
  const matchedIndicesByAlias = new Map();
  for (const [alias, criteria] of aliasCriteria.entries()) {
    const indices = [];
    next.wasteItems.forEach((item, index) => {
      if (matchesElemCriteria(item, criteria)) {
        indices.push(index);
      }
    });
    matchedIndicesByAlias.set(alias, indices);
  }

  for (const [fieldPath, value] of Object.entries(setFields)) {
    const arrayMatch = /^wasteItems\.\$\[([^\]]+)\]\.(.+)$/.exec(fieldPath);
    if (arrayMatch) {
      const [, alias, itemProp] = arrayMatch;
      const indices = matchedIndicesByAlias.get(alias) ?? [];
      for (const idx of indices) {
        next.wasteItems[idx][itemProp] =
          value instanceof mongoose.Types.ObjectId
            ? new mongoose.Types.ObjectId(value.toHexString())
            : value;
      }
      continue;
    }

    const parts = fieldPath.split('.');
    const leaf = parts.pop();
    const target = getPathValue(next, parts);
    if (target && leaf) {
      target[leaf] = value;
    }
  }

  return next;
}

function createInMemoryHarness({
  initialDoc,
  transactionMode = 'replica-set',
  failHistoryOnAttempt = null,
} = {}) {
  let committedDoc = initialDoc ? cloneDoc(initialDoc) : null;
  let committedVersion = 0;
  const historyRows = [];
  const notifications = [];
  let historyCalls = 0;

  const createCollectionOps = (txState) => {
    const readCurrent = () => (txState ? txState.doc : committedDoc);
    const writeCurrent = (doc) => {
      if (txState) {
        txState.doc = doc;
        txState.dirty = true;
      } else {
        committedDoc = doc;
        committedVersion += 1;
      }
    };

    return {
      async findRequestById(requestObjectId) {
        const doc = readCurrent();
        if (!doc || !idsEqual(doc._id, requestObjectId)) return null;
        return cloneDoc(doc);
      },

      async applyCategoryProcessing({
        requestObjectId,
        operatorObjectId,
        elemMatchPreconditions,
        setFields,
        arrayFilters,
        session,
      }) {
        const activeTx = session?._txState;
        const source = activeTx ? activeTx.doc : committedDoc;
        const filter = {
          _id: requestObjectId,
          assignedOperatorId: operatorObjectId,
          requestStatus: 'PAID',
          paymentStatus: 'PAID',
          $and: elemMatchPreconditions,
        };
        if (!source || !matchesFilter(source, filter)) {
          return null;
        }
        const mutated = applySetWithArrayFilters(source, setFields, arrayFilters);
        writeCurrent(mutated);
        return cloneDoc(mutated);
      },

      async markRequestCompleted({ requestObjectId, operatorObjectId, session }) {
        const activeTx = session?._txState;
        const source = activeTx ? activeTx.doc : committedDoc;
        const filter = {
          _id: requestObjectId,
          assignedOperatorId: operatorObjectId,
          requestStatus: 'PAID',
          paymentStatus: 'PAID',
          wasteItems: {
            $not: { $elemMatch: { processingStatus: { $ne: 'PROCESSED' } } },
          },
        };
        if (!source || !matchesFilter(source, filter)) {
          return null;
        }
        const mutated = applySetWithArrayFilters(
          source,
          { requestStatus: 'COMPLETED' },
          [],
        );
        writeCurrent(mutated);
        return cloneDoc(mutated);
      },
    };
  };

  function makeDeps({
    onBeforeUpdate = null,
    onBeforeCommit = null,
  } = {}) {
    const ops = createCollectionOps(null);
    return {
      findRequestById: ops.findRequestById,
      applyCategoryProcessing: async (params) => {
        if (onBeforeUpdate) {
          await onBeforeUpdate();
        }
        const txOps = params.session?._txState
          ? createCollectionOps(params.session._txState)
          : ops;
        return txOps.applyCategoryProcessing(params);
      },
      markRequestCompleted: async (params) => {
        const txOps = params.session?._txState
          ? createCollectionOps(params.session._txState)
          : ops;
        return txOps.markRequestCompleted(params);
      },
      rollbackCategoryProcessing: async ({
        requestObjectId,
        operatorObjectId,
        rollbackSetFields,
        rollbackArrayFilters,
        revertCompleted,
        stepStart,
      }) => {
        if (
          committedDoc &&
          idsEqual(committedDoc._id, requestObjectId) &&
          idsEqual(committedDoc.assignedOperatorId, operatorObjectId)
        ) {
          committedDoc = applySetWithArrayFilters(
            committedDoc,
            rollbackSetFields,
            rollbackArrayFilters,
          );
          if (revertCompleted && committedDoc.requestStatus === 'COMPLETED') {
            committedDoc.requestStatus = 'PAID';
          }
        }
        if (revertCompleted) {
          for (let i = historyRows.length - 1; i >= 0; i -= 1) {
            if (
              idsEqual(historyRows[i].requestId, requestObjectId) &&
              historyRows[i].status === 'COMPLETED' &&
              historyRows[i].createdAt >= stepStart
            ) {
              historyRows.splice(i, 1);
            }
          }
        }
      },
      recordCompletedHistory: async (input, session) => {
        historyCalls += 1;
        if (failHistoryOnAttempt === historyCalls) {
          throw new Error('Simulated status history write failure');
        }
        const entry = { ...input, createdAt: new Date() };
        if (session?._txState) {
          session._txState.pendingHistory.push(entry);
        } else {
          historyRows.push(entry);
        }
        return entry;
      },
      sendNotification: async (input) => {
        notifications.push(input);
      },
      startSession: async () => {
        const sessionObj = {
          _txState: null,
          async withTransaction(fn) {
            if (transactionMode === 'standalone') {
              throw new Error(
                'Transaction numbers are only allowed on a replica set member or mongos',
              );
            }

            // Simulate WiredTiger snapshot isolation + WriteConflict retry loop
            for (let attempt = 0; attempt < 5; attempt += 1) {
              const snapshotVersion = committedVersion;
              const txState = {
                doc: committedDoc ? cloneDoc(committedDoc) : null,
                dirty: false,
                pendingHistory: [],
              };
              sessionObj._txState = txState;

              try {
                await fn();
                if (onBeforeCommit) {
                  await onBeforeCommit(attempt);
                }
                if (txState.dirty && snapshotVersion !== committedVersion) {
                  const err = new Error('WriteConflict during transaction commit');
                  err.code = 112;
                  throw err;
                }
                if (txState.dirty) {
                  committedDoc = txState.doc;
                  committedVersion += 1;
                }
                historyRows.push(...txState.pendingHistory);
                sessionObj._txState = null;
                return;
              } catch (err) {
                sessionObj._txState = null;
                if (err && err.code === 112 && attempt < 4) {
                  continue;
                }
                throw err;
              }
            }
          },
          async endSession() {
            sessionObj._txState = null;
          },
        };
        return sessionObj;
      },
      loadDetails: async (_operatorId, requestId) => ({
        id: String(requestId),
        requestNumber: committedDoc.requestNumber,
        customerId: String(committedDoc.customerId),
        customer: null,
        assignedOperatorId: committedDoc.assignedOperatorId
          ? String(committedDoc.assignedOperatorId)
          : null,
        wasteItems: cloneDoc(committedDoc.wasteItems).map((item) => ({
          ...item,
          categoryId: String(item.categoryId),
        })),
        pickupAddress: committedDoc.pickupAddress,
        preferredPickupDate: committedDoc.preferredPickupDate,
        preferredPickupTime: committedDoc.preferredPickupTime,
        specialInstructions: null,
        description: null,
        wasteImage: null,
        estimatedTotalWeight: 10,
        estimatedTotalFee: 200,
        actualTotalWeight: committedDoc.actualTotalWeight,
        finalTotalFee: committedDoc.finalTotalFee,
        collectionProofImage: null,
        collectionNotes: null,
        collectionDate: committedDoc.collectionDate,
        requestStatus: committedDoc.requestStatus,
        paymentStatus: committedDoc.paymentStatus,
        createdAt: committedDoc.createdAt,
        updatedAt: committedDoc.updatedAt,
        statusHistory: cloneDoc(historyRows),
      }),
    };
  }

  return {
    getDoc: () => committedDoc,
    getHistory: () => historyRows,
    getNotifications: () => notifications,
    makeDeps,
  };
}

function makeBaseRequest({
  operatorId = new mongoose.Types.ObjectId(),
  catAId = new mongoose.Types.ObjectId(),
  catBId = new mongoose.Types.ObjectId(),
  requestStatus = 'PAID',
  paymentStatus = 'PAID',
  catAStatus = 'PENDING',
} = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    requestNumber: 'WST-202612-0101',
    customerId: new mongoose.Types.ObjectId(),
    assignedOperatorId: operatorId,
    wasteItems: [
      {
        categoryId: catAId,
        categoryName: 'Plastic',
        categoryImage: 'https://example.com/plastic.png',
        estimatedWeight: 6,
        pricePerKg: 20,
        estimatedFee: 120,
        actualWeight: 6,
        finalFee: 120,
        recyclableWeight: catAStatus === 'PROCESSED' ? 5 : null,
        nonRecyclableWeight: catAStatus === 'PROCESSED' ? 1 : null,
        processingStatus: catAStatus,
        processingNotes: catAStatus === 'PROCESSED' ? 'Done A' : null,
        recyclingCenter: catAStatus === 'PROCESSED' ? 'Center A' : null,
        processedAt: catAStatus === 'PROCESSED' ? new Date() : null,
        processedBy: catAStatus === 'PROCESSED' ? operatorId : null,
      },
      {
        categoryId: catBId,
        categoryName: 'Metal',
        categoryImage: 'https://example.com/metal.png',
        estimatedWeight: 4,
        pricePerKg: 50,
        estimatedFee: 200,
        actualWeight: 4,
        finalFee: 200,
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
      addressDetails: 'Road 1',
      city: 'Dhaka',
      district: 'Dhaka',
      serviceAreaId: new mongoose.Types.ObjectId(),
      serviceAreaName: 'Gulshan',
    },
    preferredPickupDate: new Date(),
    preferredPickupTime: '09:00 AM - 12:00 PM',
    actualTotalWeight: 10,
    finalTotalFee: 320,
    collectionDate: new Date(),
    requestStatus,
    paymentStatus,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function createTwoPartyBarrier() {
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived >= 2) {
      release();
    }
    await gate;
  };
}

test('1a. Two different categories processed concurrently (standalone atomic arrayFilters) preserve both updates and complete once', async () => {
  const operatorId = new mongoose.Types.ObjectId();
  const catAId = new mongoose.Types.ObjectId();
  const catBId = new mongoose.Types.ObjectId();
  const doc = makeBaseRequest({ operatorId, catAId, catBId });

  const harness = createInMemoryHarness({
    initialDoc: doc,
    transactionMode: 'standalone',
  });
  const barrier = createTwoPartyBarrier();

  const [resA, resB] = await Promise.all([
    processRecyclingWithDeps(
      String(operatorId),
      String(doc._id),
      {
        wasteItems: [
          {
            categoryId: String(catAId),
            recyclableWeight: 5.5,
            nonRecyclableWeight: 0.5,
            recyclingCenter: 'Dhaka North',
            processingNotes: 'Sorted clean',
          },
        ],
      },
      harness.makeDeps({ onBeforeUpdate: barrier }),
    ),
    processRecyclingWithDeps(
      String(operatorId),
      String(doc._id),
      {
        wasteItems: [
          {
            categoryId: String(catBId),
            recyclableWeight: 3,
            nonRecyclableWeight: 1,
            recyclingCenter: 'Dhaka South',
            processingNotes: 'Scrap sorted',
          },
        ],
      },
      harness.makeDeps({ onBeforeUpdate: barrier }),
    ),
  ]);

  assert.ok(resA);
  assert.ok(resB);

  const finalDoc = harness.getDoc();
  assert.equal(finalDoc.requestStatus, 'COMPLETED');

  const itemA = finalDoc.wasteItems.find((i) => idsEqual(i.categoryId, catAId));
  const itemB = finalDoc.wasteItems.find((i) => idsEqual(i.categoryId, catBId));
  assert.equal(itemA.processingStatus, 'PROCESSED');
  assert.equal(itemA.recyclableWeight, 5.5);
  assert.equal(itemA.nonRecyclableWeight, 0.5);
  assert.equal(itemA.recyclingCenter, 'Dhaka North');

  assert.equal(itemB.processingStatus, 'PROCESSED');
  assert.equal(itemB.recyclableWeight, 3);
  assert.equal(itemB.nonRecyclableWeight, 1);
  assert.equal(itemB.recyclingCenter, 'Dhaka South');

  assert.equal(harness.getHistory().length, 1);
  assert.equal(harness.getHistory()[0].status, 'COMPLETED');
  assert.equal(harness.getNotifications().length, 2); // 1 customer + 1 operator
});

test('1b & 6. Two different categories processed concurrently inside replica-set transactions with WriteConflict retry preserve both and avoid duplicate notifications', async () => {
  const operatorId = new mongoose.Types.ObjectId();
  const catAId = new mongoose.Types.ObjectId();
  const catBId = new mongoose.Types.ObjectId();
  const doc = makeBaseRequest({ operatorId, catAId, catBId });

  const harness = createInMemoryHarness({
    initialDoc: doc,
    transactionMode: 'replica-set',
  });

  let retriesSeen = 0;

  const pA = processRecyclingWithDeps(
    String(operatorId),
    String(doc._id),
    {
      wasteItems: [
        {
          categoryId: String(catAId),
          recyclableWeight: 6,
          nonRecyclableWeight: 0,
        },
      ],
    },
    harness.makeDeps(),
  );

  // Start B concurrently so attempt 0 captures snapshotVersion=0, waits for A to commit, hits WriteConflict, and retries
  const pB = processRecyclingWithDeps(
    String(operatorId),
    String(doc._id),
    {
      wasteItems: [
        {
          categoryId: String(catBId),
          recyclableWeight: 3.5,
          nonRecyclableWeight: 0.5,
        },
      ],
    },
    harness.makeDeps({
      onBeforeCommit: async (attempt) => {
        if (attempt === 0) {
          await pA;
        } else {
          retriesSeen += 1;
        }
      },
    }),
  );

  await Promise.all([pA, pB]);
  assert.equal(retriesSeen, 1);

  const finalDoc = harness.getDoc();
  assert.equal(finalDoc.requestStatus, 'COMPLETED');
  assert.equal(finalDoc.wasteItems[0].processingStatus, 'PROCESSED');
  assert.equal(finalDoc.wasteItems[0].recyclableWeight, 6);
  assert.equal(finalDoc.wasteItems[1].processingStatus, 'PROCESSED');
  assert.equal(finalDoc.wasteItems[1].recyclableWeight, 3.5);

  assert.equal(harness.getHistory().length, 1);
  assert.equal(harness.getNotifications().length, 2);
});

test('2. Same category submitted concurrently allows only one winner and rejects duplicate with 409', async () => {
  const operatorId = new mongoose.Types.ObjectId();
  const catAId = new mongoose.Types.ObjectId();
  const catBId = new mongoose.Types.ObjectId();
  const doc = makeBaseRequest({ operatorId, catAId, catBId });

  const harness = createInMemoryHarness({
    initialDoc: doc,
    transactionMode: 'standalone',
  });
  const barrier = createTwoPartyBarrier();

  const payload = {
    wasteItems: [
      {
        categoryId: String(catAId),
        recyclableWeight: 5,
        nonRecyclableWeight: 1,
      },
    ],
  };

  const results = await Promise.allSettled([
    processRecyclingWithDeps(
      String(operatorId),
      String(doc._id),
      payload,
      harness.makeDeps({ onBeforeUpdate: barrier }),
    ),
    processRecyclingWithDeps(
      String(operatorId),
      String(doc._id),
      payload,
      harness.makeDeps({ onBeforeUpdate: barrier }),
    ),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.statusCode, 409);
  assert.equal(harness.getDoc().requestStatus, 'PAID');
  assert.equal(harness.getHistory().length, 0);
});

test('3. Already processed category returns 409 without changing state', async () => {
  const operatorId = new mongoose.Types.ObjectId();
  const catAId = new mongoose.Types.ObjectId();
  const catBId = new mongoose.Types.ObjectId();
  const doc = makeBaseRequest({
    operatorId,
    catAId,
    catBId,
    catAStatus: 'PROCESSED',
  });

  const harness = createInMemoryHarness({ initialDoc: doc });

  await assert.rejects(
    () =>
      processRecyclingWithDeps(
        String(operatorId),
        String(doc._id),
        {
          wasteItems: [
            {
              categoryId: String(catAId),
              recyclableWeight: 6,
              nonRecyclableWeight: 0,
            },
          ],
        },
        harness.makeDeps(),
      ),
    (err) => err.statusCode === 409 && /already been processed/.test(err.message),
  );
});

test('4. Failed validation or standalone completion failure does not erase existing processed categories', async () => {
  const operatorId = new mongoose.Types.ObjectId();
  const catAId = new mongoose.Types.ObjectId();
  const catBId = new mongoose.Types.ObjectId();
  const doc = makeBaseRequest({
    operatorId,
    catAId,
    catBId,
    catAStatus: 'PROCESSED',
  });

  const harness = createInMemoryHarness({
    initialDoc: doc,
    transactionMode: 'standalone',
    failHistoryOnAttempt: 1,
  });

  // Invalid weight sum rejection preserves catA
  await assert.rejects(
    () =>
      processRecyclingWithDeps(
        String(operatorId),
        String(doc._id),
        {
          wasteItems: [
            {
              categoryId: String(catBId),
              recyclableWeight: 2,
              nonRecyclableWeight: 1, // != 4 kg
            },
          ],
        },
        harness.makeDeps(),
      ),
    (err) => err.statusCode === 400,
  );
  assert.equal(harness.getDoc().wasteItems[0].processingStatus, 'PROCESSED');
  assert.equal(harness.getDoc().wasteItems[0].recyclableWeight, 5);

  // Downstream history failure rolls back only catB and reverts COMPLETED while keeping catA intact
  await assert.rejects(
    () =>
      processRecyclingWithDeps(
        String(operatorId),
        String(doc._id),
        {
          wasteItems: [
            {
              categoryId: String(catBId),
              recyclableWeight: 3,
              nonRecyclableWeight: 1,
            },
          ],
        },
        harness.makeDeps(),
      ),
    /Simulated status history write failure/,
  );

  const afterRollback = harness.getDoc();
  assert.equal(afterRollback.requestStatus, 'PAID');
  assert.equal(afterRollback.wasteItems[0].processingStatus, 'PROCESSED');
  assert.equal(afterRollback.wasteItems[0].recyclableWeight, 5);
  assert.equal(afterRollback.wasteItems[1].processingStatus, 'PENDING');
  assert.equal(afterRollback.wasteItems[1].recyclableWeight, null);
  assert.equal(harness.getNotifications().length, 0);
});

test('5. Request stays PAID until final category is processed, then becomes COMPLETED once', async () => {
  const operatorId = new mongoose.Types.ObjectId();
  const catAId = new mongoose.Types.ObjectId();
  const catBId = new mongoose.Types.ObjectId();
  const doc = makeBaseRequest({ operatorId, catAId, catBId });

  const harness = createInMemoryHarness({ initialDoc: doc });

  const first = await processRecyclingWithDeps(
    String(operatorId),
    String(doc._id),
    {
      wasteItems: [
        {
          categoryId: String(catAId),
          recyclableWeight: 4,
          nonRecyclableWeight: 2,
        },
      ],
    },
    harness.makeDeps(),
  );

  assert.equal(first.requestStatus, 'PAID');
  assert.equal(harness.getHistory().length, 0);
  assert.equal(harness.getNotifications().length, 0);

  const second = await processRecyclingWithDeps(
    String(operatorId),
    String(doc._id),
    {
      wasteItems: [
        {
          categoryId: String(catBId),
          recyclableWeight: 4,
          nonRecyclableWeight: 0,
        },
      ],
    },
    harness.makeDeps(),
  );

  assert.equal(second.requestStatus, 'COMPLETED');
  assert.equal(harness.getHistory().length, 1);
  assert.equal(harness.getNotifications().length, 2);
});

test('7. Wrong operator receives 403', async () => {
  const assignedOpId = new mongoose.Types.ObjectId();
  const otherOpId = new mongoose.Types.ObjectId();
  const catAId = new mongoose.Types.ObjectId();
  const catBId = new mongoose.Types.ObjectId();
  const doc = makeBaseRequest({ operatorId: assignedOpId, catAId, catBId });

  const harness = createInMemoryHarness({ initialDoc: doc });

  await assert.rejects(
    () =>
      processRecyclingWithDeps(
        String(otherOpId),
        String(doc._id),
        {
          wasteItems: [
            {
              categoryId: String(catAId),
              recyclableWeight: 6,
              nonRecyclableWeight: 0,
            },
          ],
        },
        harness.makeDeps(),
      ),
    (err) => err.statusCode === 403,
  );
});

test('8. Unpaid or non-PAID requests reject with 400', async () => {
  const operatorId = new mongoose.Types.ObjectId();
  const catAId = new mongoose.Types.ObjectId();
  const catBId = new mongoose.Types.ObjectId();

  for (const [requestStatus, paymentStatus] of [
    ['AWAITING_PAYMENT', 'UNPAID'],
    ['AWAITING_PAYMENT', 'PENDING'],
    ['COMPLETED', 'PAID'],
    ['CANCELLED', 'UNPAID'],
  ]) {
    const doc = makeBaseRequest({
      operatorId,
      catAId,
      catBId,
      requestStatus,
      paymentStatus,
    });
    const harness = createInMemoryHarness({ initialDoc: doc });

    await assert.rejects(
      () =>
        processRecyclingWithDeps(
          String(operatorId),
          String(doc._id),
          {
            wasteItems: [
              {
                categoryId: String(catAId),
                recyclableWeight: 6,
                nonRecyclableWeight: 0,
              },
            ],
          },
          harness.makeDeps(),
        ),
      (err) => err.statusCode === 400,
    );
  }
});
