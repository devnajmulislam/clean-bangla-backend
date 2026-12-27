import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const {
  adminAnalyticsQuerySchema,
  listAdminRequestsQuerySchema,
} = await import(
  pathToFileURL(
    path.join(
      backendRoot,
      'dist/modules/collectionRequest/adminCollectionRequest.validation.js',
    ),
  ).href
);

test('adminAnalyticsQuerySchema accepts empty, open-ended, equal, and valid date ranges', () => {
  assert.equal(adminAnalyticsQuerySchema.safeParse({}).success, true);
  assert.equal(
    adminAnalyticsQuerySchema.safeParse({ startDate: '2026-12-01' }).success,
    true,
  );
  assert.equal(
    adminAnalyticsQuerySchema.safeParse({ endDate: '2026-12-31' }).success,
    true,
  );
  assert.equal(
    adminAnalyticsQuerySchema.safeParse({
      startDate: '2026-12-15',
      endDate: '2026-12-15',
    }).success,
    true,
  );
  assert.equal(
    adminAnalyticsQuerySchema.safeParse({
      startDate: '2026-12-01',
      endDate: '2026-12-27',
    }).success,
    true,
  );
});

test('adminAnalyticsQuerySchema rejects invalid date strings and startDate > endDate with clear message', () => {
  const invalidStart = adminAnalyticsQuerySchema.safeParse({
    startDate: 'not-a-date',
  });
  assert.equal(invalidStart.success, false);
  assert.equal(invalidStart.error.issues[0]?.message, 'Invalid startDate');

  const invalidEnd = adminAnalyticsQuerySchema.safeParse({
    endDate: 'bad-date',
  });
  assert.equal(invalidEnd.success, false);
  assert.equal(invalidEnd.error.issues[0]?.message, 'Invalid endDate');

  const reversedRange = adminAnalyticsQuerySchema.safeParse({
    startDate: '2026-12-28',
    endDate: '2026-12-27',
  });
  assert.equal(reversedRange.success, false);
  assert.equal(
    reversedRange.error.issues[0]?.message,
    'startDate cannot be later than endDate',
  );
});

test('listAdminRequestsQuerySchema also rejects startDate > endDate', () => {
  const reversed = listAdminRequestsQuerySchema.safeParse({
    startDate: '2026-12-20',
    endDate: '2026-12-10',
  });
  assert.equal(reversed.success, false);
  assert.equal(
    reversed.error.issues[0]?.message,
    'startDate cannot be later than endDate',
  );
});
