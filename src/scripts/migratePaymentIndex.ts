import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import { Payment } from '../modules/payment/payment.model.js';

interface IndexInfoLike {
  name?: string;
  key?: Record<string, unknown>;
  unique?: boolean;
  partialFilterExpression?: Record<string, unknown>;
}

function formatIndexes(indexes: IndexInfoLike[]) {
  return indexes.map((idx) => ({
    name: idx.name,
    key: idx.key,
    unique: Boolean(idx.unique),
    partialFilterExpression: idx.partialFilterExpression ?? null,
  }));
}

function isTargetPartialUniqueIndex(idx: IndexInfoLike): boolean {
  const keys = Object.entries(idx.key ?? {});
  const partialKeys = Object.entries(idx.partialFilterExpression ?? {});
  return (
    keys.length === 1 &&
    keys[0]?.[0] === 'requestId' &&
    keys[0]?.[1] === 1 &&
    idx.unique === true &&
    partialKeys.length === 1 &&
    partialKeys[0]?.[0] === 'status' &&
    partialKeys[0]?.[1] === 'PAID'
  );
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const execute =
    args.has('--execute') && args.has('--confirm-payment-index-migration');

  await connectDB();

  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('Database connection is not ready');
  }

  const duplicatePaid = await Payment.aggregate<{
    _id: mongoose.Types.ObjectId;
    count: number;
  }>([
    { $match: { status: 'PAID' } },
    { $group: { _id: '$requestId', count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ]);

  const collection = db.collection('payments');
  const existingIndexes = (await collection.indexes()) as IndexInfoLike[];

  console.log('Mode:', execute ? 'EXECUTE' : 'DRY-RUN (read-only)');
  console.log('Database:', db.databaseName);
  console.log('Duplicate PAID records by requestId:', duplicatePaid.length);
  console.log('Current payments indexes:', formatIndexes(existingIndexes));

  if (duplicatePaid.length > 0) {
    console.error(
      'Refusing index migration: resolve duplicate PAID rows for the same requestId before enforcing partial unique index.',
    );
    process.exitCode = 1;
    return;
  }

  const legacyRequestIdIndex = existingIndexes.find(
    (idx) => idx.name === 'requestId_1' && !isTargetPartialUniqueIndex(idx),
  );
  const existingTargetIndex = existingIndexes.find(isTargetPartialUniqueIndex);

  if (existingTargetIndex && !legacyRequestIdIndex) {
    console.log(
      `Target partial unique index (${existingTargetIndex.name ?? 'requestId_1'}) already exists with { requestId: 1 }, unique: true, partialFilterExpression: { status: "PAID" }. No changes needed.`,
    );
    return;
  }

  if (!execute) {
    const plannedOps: string[] = [];
    if (legacyRequestIdIndex) {
      plannedOps.push("dropIndex('requestId_1')");
    }
    if (!existingTargetIndex) {
      plannedOps.push(
        "createIndex({ requestId: 1 }, { unique: true, partialFilterExpression: { status: 'PAID' } })",
      );
    }
    console.log('DRY-RUN planned operations:', plannedOps);
    console.log(
      'When confirmed, execute with: npm.cmd run migrate:payment-index -- --execute --confirm-payment-index-migration',
    );
    return;
  }

  if (legacyRequestIdIndex) {
    await collection.dropIndex('requestId_1');
    console.log('Dropped legacy non-unique index: requestId_1');
  }

  if (!existingTargetIndex) {
    const createdIndexName = await collection.createIndex(
      { requestId: 1 },
      {
        unique: true,
        partialFilterExpression: { status: 'PAID' },
      },
    );
    console.log('Created targeted partial unique index:', createdIndexName);
  }

  const updatedIndexes = (await collection.indexes()) as IndexInfoLike[];
  const verifiedTarget = updatedIndexes.find(isTargetPartialUniqueIndex);
  if (!verifiedTarget) {
    throw new Error(
      'Verification failed: target partial unique index on { requestId: 1 } (status: PAID) was not found after migration.',
    );
  }

  console.log('Updated payments indexes:', formatIndexes(updatedIndexes));
}

main()
  .catch((error) => {
    console.error(
      'Payment index migration failed:',
      error instanceof Error ? error.message : 'Unknown error',
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => undefined);
  });
