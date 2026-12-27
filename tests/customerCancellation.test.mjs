import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const { cancelMyRequestWithDeps } = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/collectionRequest.service.js',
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

const ALLOWED_STATUSES = new Set(['REQUESTED', 'APPROVED', 'SCHEDULED']);

function createCancellationHarness({
  initialDoc,
  initialHistory = [],
  transactionMode = 'replica-set',
  failHistoryOnAttempt = null,
} = {}) {
  let committedDoc = initialDoc ? cloneDoc(initialDoc) : null;
  let committedVersion = 0;
  const historyRows = initialHistory.map((h) => cloneDoc(h));
  const notifications = [];
  let historyCalls = 0;

  const getStore = (session) => session?._txState;

  function makeDeps({
    onBeforeAtomicCancel = null,
    onBeforeCommit = null,
  } = {}) {
    return {
      findRequestById: async (requestObjectId, session) => {
        const tx = getStore(session);
        const doc = tx ? tx.doc : committedDoc;
        if (!doc || !idsEqual(doc._id, requestObjectId)) return null;
        return cloneDoc(doc);
      },

      cancelIfEligible: async ({
        requestObjectId,
        customerObjectId,
        session,
      }) => {
        if (onBeforeAtomicCancel) {
          await onBeforeAtomicCancel();
        }
        const tx = getStore(session);
        const current = tx ? tx.doc : committedDoc;
        if (
          !current ||
          !idsEqual(current._id, requestObjectId) ||
          !idsEqual(current.customerId, customerObjectId) ||
          !ALLOWED_STATUSES.has(current.requestStatus)
        ) {
          return null;
        }

        const previous = cloneDoc(current);
        const updated = cloneDoc(current);
        updated.requestStatus = 'CANCELLED';

        if (tx) {
          tx.doc = updated;
          tx.dirty = true;
        } else {
          committedDoc = updated;
          committedVersion += 1;
        }

        return previous;
      },

      rollbackCancellation: async ({
        requestObjectId,
        customerObjectId,
        previousStatus,
        stepStart,
      }) => {
        if (
          committedDoc &&
          idsEqual(committedDoc._id, requestObjectId) &&
          idsEqual(committedDoc.customerId, customerObjectId) &&
          committedDoc.requestStatus === 'CANCELLED'
        ) {
          committedDoc.requestStatus = previousStatus;
          committedVersion += 1;
        }
        for (let i = historyRows.length - 1; i >= 0; i -= 1) {
          if (
            idsEqual(historyRows[i].requestId, requestObjectId) &&
            historyRows[i].status === 'CANCELLED' &&
            historyRows[i].createdAt >= stepStart
          ) {
            historyRows.splice(i, 1);
          }
        }
      },

      recordCancelledHistory: async (input, session) => {
        historyCalls += 1;
        if (failHistoryOnAttempt === historyCalls) {
          throw new Error('Simulated history insert failure');
        }
        const entry = {
          _id: new mongoose.Types.ObjectId(),
          ...input,
          createdAt: new Date(),
        };
        const tx = getStore(session);
        if (tx) {
          tx.pendingHistory.push(entry);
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
                  const err = new Error('WriteConflict during commit');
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

      getHistory: async (requestObjectId) =>
        historyRows
          .filter((h) => idsEqual(h.requestId, requestObjectId))
          .map((h) => ({
            id: String(h._id),
            requestId: String(h.requestId),
            status: h.status,
            changedBy: String(h.changedBy),
            changedByRole: h.changedByRole,
            location: h.location ?? null,
            note: h.note ?? null,
            createdAt: h.createdAt,
          })),
    };
  }

  return {
    getDoc: () => committedDoc,
    setDocStatus: (nextStatus) => {
      if (committedDoc) {
        committedDoc.requestStatus = nextStatus;
        committedVersion += 1;
      }
    },
    simulateOperatorRecordCollection: () => {
      if (!committedDoc || committedDoc.requestStatus !== 'SCHEDULED') {
        return false;
      }
      committedDoc.requestStatus = 'AWAITING_PAYMENT';
      committedDoc.actualTotalWeight = 8;
      committedDoc.finalTotalFee = 160;
      committedVersion += 1;
      return true;
    },
    getHistory: () => historyRows,
    getNotifications: () => notifications,
    makeDeps,
  };
}

function makeRequest({
  requestStatus = 'REQUESTED',
  assignedOperatorId = null,
  customerId = new mongoose.Types.ObjectId(),
} = {}) {
  const catId = new mongoose.Types.ObjectId();
  return {
    _id: new mongoose.Types.ObjectId(),
    requestNumber: 'WST-202612-0077',
    customerId,
    assignedOperatorId,
    wasteItems: [
      {
        categoryId: catId,
        categoryName: 'Plastic',
        categoryImage: 'https://example.com/p.png',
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
      addressDetails: 'House 12, Road 4 (Sensitive Address)',
      city: 'Dhaka',
      district: 'Dhaka',
      serviceAreaId: new mongoose.Types.ObjectId(),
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
    paymentStatus: 'UNPAID',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function createTwoPartyBarrier() {
  let arrived = 0;
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  return async () => {
    arrived += 1;
    if (arrived >= 2) release();
    await gate;
  };
}

test('1 & 12. Customer cancels unassigned REQUESTED request cleanly without Operator notification', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const doc = makeRequest({ customerId, requestStatus: 'REQUESTED', assignedOperatorId: null });
  const existingHistory = [
    {
      _id: new mongoose.Types.ObjectId(),
      requestId: doc._id,
      status: 'REQUESTED',
      changedBy: customerId,
      changedByRole: 'CUSTOMER',
      note: 'Pickup request submitted by customer',
      createdAt: new Date('2026-12-27T00:00:00.000Z'),
    },
  ];

  const harness = createCancellationHarness({
    initialDoc: doc,
    initialHistory: existingHistory,
  });

  const res = await cancelMyRequestWithDeps(
    String(customerId),
    String(doc._id),
    'Change of plans',
    harness.makeDeps(),
  );

  assert.equal(res.requestStatus, 'CANCELLED');
  assert.equal(harness.getHistory().length, 2);
  assert.equal(harness.getHistory()[0].status, 'REQUESTED');
  assert.equal(harness.getHistory()[1].status, 'CANCELLED');
  assert.equal(harness.getHistory()[1].note, 'Change of plans');
  assert.equal(harness.getNotifications().length, 0);
});

test('2 & 11. Customer cancels assigned APPROVED request, preserving history and notifying assigned Operator once', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = makeRequest({
    customerId,
    requestStatus: 'APPROVED',
    assignedOperatorId: operatorId,
  });

  const harness = createCancellationHarness({ initialDoc: doc });

  const res = await cancelMyRequestWithDeps(
    String(customerId),
    String(doc._id),
    undefined,
    harness.makeDeps(),
  );

  assert.equal(res.requestStatus, 'CANCELLED');
  assert.equal(harness.getHistory().length, 1);
  assert.equal(harness.getHistory()[0].status, 'CANCELLED');

  assert.equal(harness.getNotifications().length, 1);
  const notif = harness.getNotifications()[0];
  assert.equal(idsEqual(notif.userId, operatorId), true);
  assert.equal(idsEqual(notif.relatedRequestId, doc._id), true);
  assert.match(notif.title, /Cancelled by Customer/i);
  assert.match(notif.message, /WST-202612-0077/);
  assert.equal(notif.message.includes('Sensitive Address'), false);
});

test('3. Customer cancels assigned SCHEDULED request and notifies assigned Operator once', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = makeRequest({
    customerId,
    requestStatus: 'SCHEDULED',
    assignedOperatorId: operatorId,
  });

  const harness = createCancellationHarness({ initialDoc: doc });
  const res = await cancelMyRequestWithDeps(
    String(customerId),
    String(doc._id),
    'Not available at home',
    harness.makeDeps(),
  );

  assert.equal(res.requestStatus, 'CANCELLED');
  assert.equal(harness.getHistory().length, 1);
  assert.equal(harness.getNotifications().length, 1);
  assert.equal(idsEqual(harness.getNotifications()[0].userId, operatorId), true);
});

test('4, 5, 6 & 13. Cannot cancel COLLECTED, AWAITING_PAYMENT, PAID, or COMPLETED requests (no history/notification)', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();

  for (const status of ['COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED']) {
    const doc = makeRequest({
      customerId,
      requestStatus: status,
      assignedOperatorId: operatorId,
    });
    const harness = createCancellationHarness({ initialDoc: doc });

    await assert.rejects(
      () =>
        cancelMyRequestWithDeps(
          String(customerId),
          String(doc._id),
          'Cancel attempt',
          harness.makeDeps(),
        ),
      (err) => err.statusCode === 400,
    );

    assert.equal(harness.getDoc().requestStatus, status);
    assert.equal(harness.getHistory().length, 0);
    assert.equal(harness.getNotifications().length, 0);
  }
});

test('7 & 13. Wrong customer receives 403 and creates neither history nor notification', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const otherCustomerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = makeRequest({
    customerId: ownerId,
    requestStatus: 'SCHEDULED',
    assignedOperatorId: operatorId,
  });

  const harness = createCancellationHarness({ initialDoc: doc });

  await assert.rejects(
    () =>
      cancelMyRequestWithDeps(
        String(otherCustomerId),
        String(doc._id),
        'Unauthorized cancel',
        harness.makeDeps(),
      ),
    (err) => err.statusCode === 403,
  );

  assert.equal(harness.getDoc().requestStatus, 'SCHEDULED');
  assert.equal(harness.getHistory().length, 0);
  assert.equal(harness.getNotifications().length, 0);
});

test('8 & 10. Two concurrent cancellation attempts allow only one transition, one history, and one Operator notification', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = makeRequest({
    customerId,
    requestStatus: 'SCHEDULED',
    assignedOperatorId: operatorId,
  });

  // Standalone mode barrier right before atomic update so BOTH requests pass initialDoc check concurrently
  const standaloneHarness = createCancellationHarness({
    initialDoc: doc,
    transactionMode: 'standalone',
  });
  const barrier = createTwoPartyBarrier();

  const results = await Promise.allSettled([
    cancelMyRequestWithDeps(
      String(customerId),
      String(doc._id),
      'First click',
      standaloneHarness.makeDeps({ onBeforeAtomicCancel: barrier }),
    ),
    cancelMyRequestWithDeps(
      String(customerId),
      String(doc._id),
      'Second click',
      standaloneHarness.makeDeps({ onBeforeAtomicCancel: barrier }),
    ),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.statusCode, 409);
  assert.equal(standaloneHarness.getDoc().requestStatus, 'CANCELLED');
  assert.equal(standaloneHarness.getHistory().length, 1);
  assert.equal(standaloneHarness.getNotifications().length, 1);
});

test('9a. Concurrent cancellation cannot overwrite Operator recordCollection (AWAITING_PAYMENT)', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = makeRequest({
    customerId,
    requestStatus: 'SCHEDULED',
    assignedOperatorId: operatorId,
  });

  const harness = createCancellationHarness({
    initialDoc: doc,
    transactionMode: 'standalone',
  });

  // Simulate Operator completing collection AFTER customer pre-check passed, RIGHT BEFORE atomic cancelIfEligible executes
  await assert.rejects(
    () =>
      cancelMyRequestWithDeps(
        String(customerId),
        String(doc._id),
        'Too late',
        harness.makeDeps({
          onBeforeAtomicCancel: async () => {
            const collected = harness.simulateOperatorRecordCollection();
            assert.equal(collected, true);
          },
        }),
      ),
    (err) => err.statusCode === 409,
  );

  assert.equal(harness.getDoc().requestStatus, 'AWAITING_PAYMENT');
  assert.equal(harness.getHistory().length, 0);
  assert.equal(harness.getNotifications().length, 0);
});

test('9b. When Customer atomic cancellation wins first, Operator collection precondition blocks overwrite', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = makeRequest({
    customerId,
    requestStatus: 'SCHEDULED',
    assignedOperatorId: operatorId,
  });

  const harness = createCancellationHarness({ initialDoc: doc });
  await cancelMyRequestWithDeps(
    String(customerId),
    String(doc._id),
    'Customer won race',
    harness.makeDeps(),
  );

  const operatorWon = harness.simulateOperatorRecordCollection();
  assert.equal(operatorWon, false);
  assert.equal(harness.getDoc().requestStatus, 'CANCELLED');
  assert.equal(harness.getNotifications().length, 1);
});

test('10b & 11b. Replica-set WriteConflict transaction retry does not duplicate history or notifications', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = makeRequest({
    customerId,
    requestStatus: 'APPROVED',
    assignedOperatorId: operatorId,
  });

  const harness = createCancellationHarness({
    initialDoc: doc,
    transactionMode: 'replica-set',
  });

  let concurrentAttemptTriggered = false;
  let retriesSeen = 0;

  // Simulate another concurrent update on unrelated field bumping version before attempt 0 commits,
  // forcing withTransaction to retry the callback on attempt 1
  const res = await cancelMyRequestWithDeps(
    String(customerId),
    String(doc._id),
    'With retry',
    harness.makeDeps({
      onBeforeCommit: async (attempt) => {
        if (attempt === 0 && !concurrentAttemptTriggered) {
          concurrentAttemptTriggered = true;
          harness.setDocStatus('APPROVED'); // bumps committedVersion while staying APPROVED
        } else if (attempt > 0) {
          retriesSeen += 1;
        }
      },
    }),
  );

  assert.equal(retriesSeen, 1);
  assert.equal(res.requestStatus, 'CANCELLED');
  assert.equal(harness.getHistory().length, 1);
  assert.equal(harness.getNotifications().length, 1);
});

test('13b. Failed history creation in standalone mode rolls back CANCELLED status and sends no notification', async () => {
  const customerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();
  const doc = makeRequest({
    customerId,
    requestStatus: 'SCHEDULED',
    assignedOperatorId: operatorId,
  });

  const harness = createCancellationHarness({
    initialDoc: doc,
    transactionMode: 'standalone',
    failHistoryOnAttempt: 1,
  });

  await assert.rejects(
    () =>
      cancelMyRequestWithDeps(
        String(customerId),
        String(doc._id),
        'Rollback test',
        harness.makeDeps(),
      ),
    /Simulated history insert failure/,
  );

  assert.equal(harness.getDoc().requestStatus, 'SCHEDULED');
  assert.equal(harness.getHistory().length, 0);
  assert.equal(harness.getNotifications().length, 0);
});
