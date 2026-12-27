import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { z } from 'zod';
import connectDB from '../config/db.js';
import { hashPassword } from '../utils/password.js';

export type DemoRole = 'ADMIN' | 'OPERATOR' | 'CUSTOMER';

interface CollectionLike {
  findOne: (
    filter: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<Record<string, unknown> | null>;
  insertOne: (doc: Record<string, unknown>) => Promise<unknown>;
  deleteOne: (filter: Record<string, unknown>) => Promise<unknown>;
}

export interface DemoSeedDatabaseAdapter {
  databaseName: string;
  usersCollection: CollectionLike;
  accountsCollection: CollectionLike;
}

export interface RunSeedDemoOptions {
  argv?: string[];
  env?: NodeJS.ProcessEnv;
  getDatabase?: () => Promise<DemoSeedDatabaseAdapter>;
  log?: (message: string) => void;
  errorLog?: (message: string) => void;
}

interface RoleConfigSpec {
  role: DemoRole;
  defaultName: string;
  emailKey: string;
  passwordKey: string;
  nameKey: string;
  phone?: string;
}

const ROLE_SPECS: readonly RoleConfigSpec[] = [
  {
    role: 'ADMIN',
    defaultName: 'Demo Administrator',
    emailKey: 'DEMO_ADMIN_EMAIL',
    passwordKey: 'DEMO_ADMIN_PASSWORD',
    nameKey: 'DEMO_ADMIN_NAME',
  },
  {
    role: 'OPERATOR',
    defaultName: 'Demo Operator',
    emailKey: 'DEMO_OPERATOR_EMAIL',
    passwordKey: 'DEMO_OPERATOR_PASSWORD',
    nameKey: 'DEMO_OPERATOR_NAME',
    phone: '+8801700000102',
  },
  {
    role: 'CUSTOMER',
    defaultName: 'Demo Customer',
    emailKey: 'DEMO_CUSTOMER_EMAIL',
    passwordKey: 'DEMO_CUSTOMER_PASSWORD',
    nameKey: 'DEMO_CUSTOMER_NAME',
    phone: '+8801700000103',
  },
];

const emailSchema = z.string().trim().email();
const passwordSchema = z.string().min(8).max(128);

async function defaultDatabaseAdapter(): Promise<DemoSeedDatabaseAdapter> {
  await connectDB();
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('Database connection is not ready');
  }
  return {
    databaseName: db.databaseName,
    usersCollection: db.collection('users') as unknown as CollectionLike,
    accountsCollection: db.collection('accounts') as unknown as CollectionLike,
  };
}

export async function runSeedDemoAccounts(
  options: RunSeedDemoOptions = {},
): Promise<number> {
  const argv = new Set(options.argv ?? process.argv.slice(2));
  const envMap = options.env ?? process.env;
  const log = options.log ?? ((msg: string) => console.log(msg));
  const errorLog = options.errorLog ?? ((msg: string) => console.error(msg));

  const hasExecute = argv.has('--execute');
  const hasConfirm = argv.has('--confirm-demo-accounts');
  const execute = hasExecute && hasConfirm;

  const personalAdminEmail = envMap.ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const db = await (options.getDatabase ?? defaultDatabaseAdapter)();

  log(`Mode: ${execute ? 'EXECUTE' : 'DRY-RUN (read-only)'}`);
  log(`Database: ${db.databaseName}`);

  const configuredTargets: Array<{
    spec: RoleConfigSpec;
    email: string;
    name: string;
    password: string;
  }> = [];

  for (const spec of ROLE_SPECS) {
    const rawEmail = envMap[spec.emailKey]?.trim().toLowerCase() ?? '';
    const rawPassword = envMap[spec.passwordKey] ?? '';
    const name = envMap[spec.nameKey]?.trim() || spec.defaultName;

    if (!rawEmail && !rawPassword) {
      log(
        `[${spec.role}] Skipped: ${spec.emailKey} and ${spec.passwordKey} not set`,
      );
      continue;
    }

    if (!emailSchema.safeParse(rawEmail).success) {
      errorLog(`[${spec.role}] Invalid email configured in ${spec.emailKey}`);
      return 1;
    }

    if (personalAdminEmail && rawEmail === personalAdminEmail) {
      errorLog(
        `[${spec.role}] Refusing to use personal ADMIN_EMAIL (${rawEmail}) as a public demo account`,
      );
      return 1;
    }

    if (!passwordSchema.safeParse(rawPassword).success) {
      errorLog(
        `[${spec.role}] Password in ${spec.passwordKey} must be 8-128 characters`,
      );
      return 1;
    }

    const existing = await db.usersCollection.findOne(
      { email: rawEmail },
      { projection: { _id: 1, role: 1, isDemo: 1 } },
    );

    if (existing && existing.isDemo !== true) {
      errorLog(
        `[${spec.role}] Account collision: ${rawEmail} already exists as a non-demo ${String(existing.role)} account. Refusing to modify.`,
      );
      return 1;
    }

    log(
      `[${spec.role}] Target=${rawEmail} existsAsDemo=${Boolean(existing?.isDemo === true)}`,
    );

    configuredTargets.push({ spec, email: rawEmail, name, password: rawPassword });
  }

  if (configuredTargets.length === 0) {
    errorLog(
      'No valid demo account env variables provided. Configure DEMO_ADMIN_EMAIL/PASSWORD, DEMO_OPERATOR_EMAIL/PASSWORD, and DEMO_CUSTOMER_EMAIL/PASSWORD first.',
    );
    return 1;
  }

  const uniqueEmails = new Set(configuredTargets.map((t) => t.email));
  if (uniqueEmails.size !== configuredTargets.length) {
    errorLog('Demo roles must use distinct email addresses.');
    return 1;
  }

  if (!execute) {
    if (hasExecute !== hasConfirm) {
      log(
        'Both --execute and --confirm-demo-accounts are required to write. Exiting without database changes.',
      );
    }
    log(
      'DRY-RUN complete. To create dedicated demo accounts, run: npm.cmd run seed:demo -- --execute --confirm-demo-accounts',
    );
    return 0;
  }

  for (const target of configuredTargets) {
    const existing = await db.usersCollection.findOne(
      { email: target.email },
      { projection: { _id: 1, isDemo: 1 } },
    );
    if (existing) {
      log(
        `[${target.spec.role}] Dedicated demo user ${target.email} already exists; skipping creation.`,
      );
      continue;
    }

    const now = new Date();
    const userId = new mongoose.Types.ObjectId();
    const hashedPassword = await hashPassword(target.password);

    await db.usersCollection.insertOne({
      _id: userId,
      name: target.name,
      email: target.email,
      emailVerified: true,
      phone: target.spec.phone ?? null,
      image: null,
      role: target.spec.role,
      isActive: true,
      isDemo: true,
      createdAt: now,
      updatedAt: now,
    });

    try {
      await db.accountsCollection.insertOne({
        _id: new mongoose.Types.ObjectId(),
        accountId: String(userId),
        providerId: 'credential',
        userId,
        password: hashedPassword,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      await db.usersCollection.deleteOne({ _id: userId });
      throw err;
    }

    log(`[${target.spec.role}] Created dedicated demo account cleanly.`);
  }

  return 0;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  runSeedDemoAccounts()
    .then(async (code) => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
      process.exit(code);
    })
    .catch(async (err) => {
      console.error(
        'Demo seed failed:',
        err instanceof Error ? err.message : 'Unknown error',
      );
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
      process.exit(1);
    });
}
