import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import { Payment } from '../modules/payment/payment.model.js';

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
  const existingIndexes = await collection.indexes();

  console.log('Mode:', execute ? 'EXECUTE' : 'DRY-RUN (read-only)');
  console.log('Database:', db.databaseName);
  console.log('Duplicate PAID records by requestId:', duplicatePaid.length);
  console.log(
    'Current payments indexes:',
    existingIndexes.map((idx) => ({
      name: idx.name,
      key: idx.key,
      unique: Boolean(idx.unique),
      partialFilterExpression: idx.partialFilterExpression ?? null,
    })),
  );

  if (duplicatePaid.length > 0) {
    console.error(
      'Refusing index migration: resolve duplicate PAID rows for the same requestId before enforcing partial unique index.',
    );
    process.exitCode = 1;
    return;
  }

  const legacyRequestIdIndex = existingIndexes.find(
    (idx) =>
      idx.name === 'requestId_1' &&
      (!idx.unique || idx.partialFilterExpression?.status !== 'PAID'),
  );

  if (!execute) {
    console.log(
      legacyRequestIdIndex
        ? 'DRY-RUN: Legacy non-unique requestId_1 index detected. When confirmed, re-run with --execute --confirm-payment-index-migration.'
        : 'DRY-RUN: No legacy non-unique requestId_1 conflict detected; syncIndexes() can ensure schema parity.',
    );
    return;
  }

  if (legacyRequestIdIndex) {
    await collection.dropIndex('requestId_1');
    console.log('Dropped legacy non-unique index: requestId_1');
  }

  await Payment.syncIndexes();
  const updatedIndexes = await collection.indexes();
  console.log(
    'Updated payments indexes:',
    updatedIndexes.map((idx) => ({
      name: idx.name,
      key: idx.key,
      unique: Boolean(idx.unique),
      partialFilterExpression: idx.partialFilterExpression ?? null,
    })),
  );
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
