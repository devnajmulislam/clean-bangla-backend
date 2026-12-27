import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');
const frontendRoot = path.resolve(backendRoot, '..', 'clean-bangla');

const { runSeedAdmin } = await import(
  pathToFileURL(path.join(backendRoot, 'dist/scripts/seedAdmin.js')).href
);

// Use Better Auth's actual password verifier when sibling frontend deps exist
let verifyPasswordWithBetterAuth = null;
try {
  const { verifyPassword } = await import(
    pathToFileURL(
      path.join(
        frontendRoot,
        'node_modules/better-auth/dist/crypto/password.mjs',
      ),
    ).href
  );
  verifyPasswordWithBetterAuth = verifyPassword;
} catch {
  const req = createRequire(path.join(backendRoot, 'package.json'));
  assert.ok(req);
}

function createFakeCollection(initialDocs = [], options = {}) {
  const docs = initialDocs.map((d) => ({ ...d }));
  const stats = { inserts: 0, deletes: 0 };

  const matches = (doc, filter) =>
    Object.entries(filter).every(([key, val]) => String(doc[key]) === String(val));

  return {
    docs,
    stats,
    async countDocuments(filter) {
      return docs.filter((d) => matches(d, filter)).length;
    },
    async findOne(filter) {
      return docs.find((d) => matches(d, filter)) ?? null;
    },
    async insertOne(doc) {
      if (options.failOnInsert) {
        throw new Error('Simulated accounts insert failure');
      }
      stats.inserts += 1;
      docs.push({ ...doc });
      return { insertedId: doc._id };
    },
    async deleteOne(filter) {
      const idx = docs.findIndex((d) => matches(d, filter));
      if (idx !== -1) {
        stats.deletes += 1;
        docs.splice(idx, 1);
      }
      return { deletedCount: idx === -1 ? 0 : 1 };
    },
  };
}

function createMockDatabase({ initialUsers = [], initialAccounts = [], failAccountsInsert = false } = {}) {
  const usersCollection = createFakeCollection(initialUsers);
  const accountsCollection = createFakeCollection(initialAccounts, {
    failOnInsert: failAccountsInsert,
  });

  return {
    usersCollection,
    accountsCollection,
    adapter: {
      databaseName: 'isolated_mock_test_db',
      usersCollection,
      accountsCollection,
    },
  };
}

function createFakeTty(inputs) {
  const stdin = new EventEmitter();
  stdin.isTTY = true;
  stdin.rawModes = [];
  stdin.setRawMode = (mode) => stdin.rawModes.push(mode);
  stdin.setEncoding = () => {};
  stdin.pause = () => {};
  stdin.resume = () => {
    const next = inputs.shift();
    if (next !== undefined) {
      queueMicrotask(() => {
        for (const ch of next) {
          stdin.emit('data', ch);
        }
        stdin.emit('data', '\n');
      });
    }
  };

  let output = '';
  const stdout = {
    write: (chunk) => {
      output += String(chunk);
    },
    getText: () => output,
  };

  return { stdin, stdout };
}

test('default dry-run performs zero database writes and prints target DB details', async () => {
  const mockDb = createMockDatabase();
  const logs = [];

  const code = await runSeedAdmin({
    argv: [],
    env: { ADMIN_EMAIL: 'admin@example.com' },
    getDatabase: async () => mockDb.adapter,
    log: (m) => logs.push(m),
    errorLog: (m) => logs.push(m),
  });

  assert.equal(code, 0);
  assert.equal(mockDb.usersCollection.stats.inserts, 0);
  assert.equal(mockDb.accountsCollection.stats.inserts, 0);
  const text = logs.join('\n');
  assert.match(text, /Mode: DRY-RUN/);
  assert.match(text, /Database: isolated_mock_test_db/);
  assert.match(text, /Current ADMIN count: 0/);
  assert.match(text, /Requested email already exists: false/);
});

test('missing either confirmation flag performs zero database writes', async () => {
  for (const argv of [['--execute'], ['--confirm-admin-bootstrap']]) {
    const mockDb = createMockDatabase();
    const logs = [];
    const code = await runSeedAdmin({
      argv,
      env: {
        ADMIN_NAME: 'Admin',
        ADMIN_EMAIL: 'admin@example.com',
        ADMIN_PASSWORD: 'StrongPassword123!',
      },
      getDatabase: async () => mockDb.adapter,
      log: (m) => logs.push(m),
    });
    assert.equal(code, 0);
    assert.equal(mockDb.usersCollection.stats.inserts, 0);
    assert.equal(mockDb.accountsCollection.stats.inserts, 0);
  }
});

test('masked prompt aborts safely on non-interactive terminal', async () => {
  const mockDb = createMockDatabase();
  const errors = [];
  const nonTtyStdin = new EventEmitter();
  nonTtyStdin.isTTY = false;

  const code = await runSeedAdmin({
    argv: ['--prompt-password', '--execute', '--confirm-admin-bootstrap'],
    env: { ADMIN_NAME: 'Admin', ADMIN_EMAIL: 'admin@example.com' },
    stdin: nonTtyStdin,
    stdout: { write: () => {} },
    getDatabase: async () => mockDb.adapter,
    log: () => {},
    errorLog: (m) => errors.push(m),
  });

  assert.equal(code, 1);
  assert.equal(mockDb.usersCollection.stats.inserts, 0);
  assert.match(errors[0] ?? '', /Interactive TTY terminal required/);
});

test('password mismatch aborts without creating any user or account', async () => {
  const mockDb = createMockDatabase();
  const errors = [];
  const { stdin, stdout } = createFakeTty(['FirstPass123!', 'SecondPass123!']);

  const code = await runSeedAdmin({
    argv: ['--prompt-password', '--execute', '--confirm-admin-bootstrap'],
    env: { ADMIN_NAME: 'Admin', ADMIN_EMAIL: 'admin@example.com' },
    stdin,
    stdout,
    getDatabase: async () => mockDb.adapter,
    log: () => {},
    errorLog: (m) => errors.push(m),
  });

  assert.equal(code, 1);
  assert.equal(mockDb.usersCollection.docs.length, 0);
  assert.equal(mockDb.accountsCollection.docs.length, 0);
  assert.match(errors[0] ?? '', /do not match/i);
});

test('short password under 8 characters is rejected cleanly', async () => {
  const mockDb = createMockDatabase();
  const errors = [];
  const { stdin, stdout } = createFakeTty(['short7']);

  const code = await runSeedAdmin({
    argv: ['--prompt-password', '--execute', '--confirm-admin-bootstrap'],
    env: { ADMIN_NAME: 'Admin', ADMIN_EMAIL: 'admin@example.com' },
    stdin,
    stdout,
    getDatabase: async () => mockDb.adapter,
    log: () => {},
    errorLog: (m) => errors.push(m),
  });

  assert.equal(code, 1);
  assert.equal(mockDb.usersCollection.stats.inserts, 0);
  assert.match(errors[0] ?? '', /at least 8 characters/i);
});

test('both confirmation flags + masked prompt create verified Better Auth ADMIN cleanly', async () => {
  const mockDb = createMockDatabase();
  const secretPass = 'CleanBanglaAdmin#2026!';
  const { stdin, stdout } = createFakeTty([secretPass, secretPass]);
  const logs = [];

  const code = await runSeedAdmin({
    argv: ['--prompt-password', '--execute', '--confirm-admin-bootstrap'],
    env: {
      ADMIN_NAME: 'Platform Admin',
      ADMIN_EMAIL: 'Admin@CleanBangla.Test',
      ADMIN_PHONE: '+8801700000001',
    },
    stdin,
    stdout,
    getDatabase: async () => mockDb.adapter,
    log: (m) => logs.push(m),
    errorLog: (m) => logs.push(m),
  });

  assert.equal(code, 0);
  assert.equal(mockDb.usersCollection.docs.length, 1);
  assert.equal(mockDb.accountsCollection.docs.length, 1);

  const createdUser = mockDb.usersCollection.docs[0];
  const createdAccount = mockDb.accountsCollection.docs[0];
  assert.equal(createdUser.email, 'admin@cleanbangla.test');
  assert.equal(createdUser.role, 'ADMIN');
  assert.equal(createdUser.image, null);
  assert.equal(createdUser.emailVerified, true);
  assert.equal(createdUser.isActive, true);
  assert.equal(createdAccount.providerId, 'credential');
  assert.equal(String(createdAccount.userId), String(createdUser._id));
  assert.equal(createdAccount.accountId, String(createdUser._id));

  // Ensure zero password leakage in stdout or logs
  const screenText = stdout.getText();
  const logText = logs.join('\n');
  assert.ok(!screenText.includes('CleanBanglaAdmin'));
  assert.ok(screenText.includes('*'.repeat(secretPass.length)));
  assert.ok(!logText.includes('CleanBanglaAdmin'));

  if (verifyPasswordWithBetterAuth) {
    assert.equal(
      await verifyPasswordWithBetterAuth({
        hash: createdAccount.password,
        password: secretPass,
      }),
      true,
    );
    assert.equal(
      await verifyPasswordWithBetterAuth({
        hash: createdAccount.password,
        password: 'WrongPassword!',
      }),
      false,
    );
  }
});

test('existing ADMIN prevents duplicate creation', async () => {
  const mockDb = createMockDatabase({
    initialUsers: [{ _id: '1', email: 'existing@cleanbangla.test', role: 'ADMIN' }],
  });
  const logs = [];

  const code = await runSeedAdmin({
    argv: ['--prompt-password', '--execute', '--confirm-admin-bootstrap'],
    env: { ADMIN_NAME: 'Admin 2', ADMIN_EMAIL: 'admin2@cleanbangla.test' },
    getDatabase: async () => mockDb.adapter,
    log: (m) => logs.push(m),
  });

  assert.equal(code, 0);
  assert.equal(mockDb.usersCollection.stats.inserts, 0);
  assert.match(logs.join('\n'), /Initial ADMIN already exists/);
});

test('existing CUSTOMER or OPERATOR email is never promoted to ADMIN', async () => {
  for (const role of ['CUSTOMER', 'OPERATOR']) {
    const mockDb = createMockDatabase({
      initialUsers: [{ _id: '1', email: 'user@cleanbangla.test', role }],
    });
    const errors = [];

    const code = await runSeedAdmin({
      argv: ['--prompt-password', '--execute', '--confirm-admin-bootstrap'],
      env: { ADMIN_NAME: 'Promoted', ADMIN_EMAIL: 'user@cleanbangla.test' },
      getDatabase: async () => mockDb.adapter,
      log: () => {},
      errorLog: (m) => errors.push(m),
    });

    assert.equal(code, 1);
    assert.equal(mockDb.usersCollection.docs[0].role, role);
    assert.equal(mockDb.usersCollection.stats.inserts, 0);
    assert.match(errors[0] ?? '', /already registered/);
  }
});

test('account insertion failure rolls back created ADMIN user cleanly', async () => {
  const mockDb = createMockDatabase({ failAccountsInsert: true });
  const { stdin, stdout } = createFakeTty(['RollbackPass#123', 'RollbackPass#123']);

  await assert.rejects(
    runSeedAdmin({
      argv: ['--prompt-password', '--execute', '--confirm-admin-bootstrap'],
      env: { ADMIN_NAME: 'Admin', ADMIN_EMAIL: 'rollback@cleanbangla.test' },
      stdin,
      stdout,
      getDatabase: async () => mockDb.adapter,
      log: () => {},
      errorLog: () => {},
    }),
    /Simulated accounts insert failure/,
  );

  assert.equal(mockDb.usersCollection.docs.length, 0);
  assert.equal(mockDb.usersCollection.stats.deletes, 1);
  assert.equal(mockDb.accountsCollection.docs.length, 0);
});
