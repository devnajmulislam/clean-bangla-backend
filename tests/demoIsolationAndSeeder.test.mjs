import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const { rejectDemoMutations } = await import(
  pathToFileURL(path.join(backendRoot, 'dist/middlewares/auth.js')).href
);

const { runSeedDemoAccounts } = await import(
  pathToFileURL(path.join(backendRoot, 'dist/scripts/seedDemoAccounts.js')).href
);

test('rejectDemoMutations blocks demo users with 403 while allowing non-demo admins', () => {
  let demoNextArg = null;
  rejectDemoMutations(
    {
      user: {
        id: '1',
        email: 'demo-admin@example.com',
        role: 'ADMIN',
        isActive: true,
        isDemo: true,
      },
    },
    {},
    (err) => {
      demoNextArg = err ?? null;
    },
  );
  assert.equal(demoNextArg?.statusCode, 403);

  let realNextArg = 'UNSET';
  rejectDemoMutations(
    {
      user: {
        id: '2',
        email: 'admin@example.com',
        role: 'ADMIN',
        isActive: true,
        isDemo: false,
      },
    },
    {},
    (err) => {
      realNextArg = err;
    },
  );
  assert.equal(realNextArg, undefined);
});

function createMemorySeedDb(initialUsers = []) {
  const users = [...initialUsers];
  const accounts = [];
  return {
    users,
    accounts,
    adapter: {
      databaseName: 'mock-clean-bangla',
      usersCollection: {
        findOne: async (filter) =>
          users.find((u) => u.email === filter.email) ?? null,
        insertOne: async (doc) => {
          users.push(doc);
        },
        deleteOne: async (filter) => {
          const idx = users.findIndex(
            (u) => String(u._id) === String(filter._id),
          );
          if (idx >= 0) users.splice(idx, 1);
        },
      },
      accountsCollection: {
        findOne: async () => null,
        insertOne: async (doc) => {
          accounts.push(doc);
        },
        deleteOne: async () => {},
      },
    },
  };
}

test('seedDemoAccounts dry-run performs zero DB writes, blocks personal admin collision, and creates isolated demo users on confirmation', async () => {
  const personalEmail = 'owner-personal@example.com';
  const envBase = {
    ADMIN_EMAIL: personalEmail,
    DEMO_ADMIN_EMAIL: 'demo-admin@cleanbangla.demo',
    DEMO_ADMIN_PASSWORD: 'DemoAdminPassword123!',
    DEMO_OPERATOR_EMAIL: 'demo-operator@cleanbangla.demo',
    DEMO_OPERATOR_PASSWORD: 'DemoOperatorPassword123!',
    DEMO_CUSTOMER_EMAIL: 'demo-customer@cleanbangla.demo',
    DEMO_CUSTOMER_PASSWORD: 'DemoCustomerPassword123!',
  };

  // Dry run writes 0 docs
  const dryDb = createMemorySeedDb();
  const dryLogs = [];
  const dryCode = await runSeedDemoAccounts({
    argv: [],
    env: envBase,
    getDatabase: async () => dryDb.adapter,
    log: (m) => dryLogs.push(m),
    errorLog: (m) => dryLogs.push(m),
  });
  assert.equal(dryCode, 0);
  assert.equal(dryDb.users.length, 0);
  assert.equal(dryDb.accounts.length, 0);
  assert.equal(dryLogs.some((l) => l.includes('DRY-RUN')), true);

  // Refuses personal ADMIN_EMAIL
  const personalFailDb = createMemorySeedDb();
  const personalErrors = [];
  const personalCode = await runSeedDemoAccounts({
    argv: ['--execute', '--confirm-demo-accounts'],
    env: {
      ...envBase,
      DEMO_ADMIN_EMAIL: personalEmail,
    },
    getDatabase: async () => personalFailDb.adapter,
    log: () => {},
    errorLog: (m) => personalErrors.push(m),
  });
  assert.equal(personalCode, 1);
  assert.equal(personalFailDb.users.length, 0);
  assert.match(personalErrors[0], /Refusing to use personal ADMIN_EMAIL/);

  // Refuses colliding non-demo existing user
  const collisionDb = createMemorySeedDb([
    {
      _id: new mongoose.Types.ObjectId(),
      email: 'demo-customer@cleanbangla.demo',
      role: 'CUSTOMER',
      isDemo: false,
    },
  ]);
  const collisionCode = await runSeedDemoAccounts({
    argv: ['--execute', '--confirm-demo-accounts'],
    env: envBase,
    getDatabase: async () => collisionDb.adapter,
    log: () => {},
    errorLog: () => {},
  });
  assert.equal(collisionCode, 1);
  assert.equal(collisionDb.accounts.length, 0);

  // Executes cleanly with confirmation flags and creates 3 isolated isDemo=true accounts without printing passwords
  const execDb = createMemorySeedDb();
  const logs = [];
  const execCode = await runSeedDemoAccounts({
    argv: ['--execute', '--confirm-demo-accounts'],
    env: envBase,
    getDatabase: async () => execDb.adapter,
    log: (m) => logs.push(m),
    errorLog: (m) => logs.push(m),
  });
  assert.equal(execCode, 0);
  assert.equal(execDb.users.length, 3);
  assert.equal(execDb.accounts.length, 3);
  assert.equal(
    execDb.users.every((u) => u.isDemo === true && u.isActive === true),
    true,
  );
  assert.equal(logs.join('\n').includes('DemoAdminPassword123!'), false);
});
