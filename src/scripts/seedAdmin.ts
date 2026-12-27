import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { z } from 'zod';
import connectDB from '../config/db.js';
import { hashPassword } from '../utils/password.js';

const adminMetaSchema = z.object({
  name: z.string().trim().min(2, 'ADMIN_NAME must be at least 2 characters'),
  email: z.string().trim().email('ADMIN_EMAIL must be a valid email address'),
  phone: z.string().trim().min(6).max(20).optional(),
});

const adminPasswordSchema = z
  .string()
  .min(8, 'Admin password must be at least 8 characters')
  .max(128, 'Admin password is too long');

export interface MaskedInputStream {
  isTTY?: boolean;
  setRawMode?: (mode: boolean) => unknown;
  setEncoding?: (enc: BufferEncoding) => unknown;
  resume?: () => unknown;
  pause?: () => unknown;
  on: (event: 'data', listener: (chunk: Buffer | string) => void) => unknown;
  removeListener: (
    event: 'data',
    listener: (chunk: Buffer | string) => void,
  ) => unknown;
}

export interface MaskedOutputStream {
  write: (chunk: string) => unknown;
}

export interface CollectionLike {
  countDocuments: (filter: Record<string, unknown>) => Promise<number>;
  findOne: (
    filter: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<Record<string, unknown> | null>;
  insertOne: (doc: Record<string, unknown>) => Promise<unknown>;
  deleteOne: (filter: Record<string, unknown>) => Promise<unknown>;
}

export interface SeedDatabaseAdapter {
  databaseName: string;
  usersCollection: CollectionLike;
  accountsCollection: CollectionLike;
}

export interface RunSeedAdminOptions {
  argv?: string[];
  env?: NodeJS.ProcessEnv;
  stdin?: MaskedInputStream;
  stdout?: MaskedOutputStream;
  getDatabase?: () => Promise<SeedDatabaseAdapter>;
  log?: (message: string) => void;
  errorLog?: (message: string) => void;
}

export async function readMaskedPassword(
  promptLabel: string,
  stdin: MaskedInputStream = process.stdin,
  stdout: MaskedOutputStream = process.stdout,
): Promise<string> {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error(
      'Interactive TTY terminal required for masked password prompt (--prompt-password). Aborting safely.',
    );
  }

  return await new Promise<string>((resolve, reject) => {
    const chars: string[] = [];
    let settled = false;

    const cleanup = () => {
      stdin.removeListener('data', onData);
      try {
        stdin.setRawMode?.(false);
      } catch {
        // Ignore raw mode restore failures on stream shutdown.
      }
      stdin.pause?.();
    };

    const finish = (value: string, err?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      stdout.write('\n');
      if (err) reject(err);
      else resolve(value);
    };

    const onData = (chunk: Buffer | string) => {
      const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (str.startsWith('\u001b')) {
        return;
      }
      for (const ch of str) {
        const code = ch.codePointAt(0) ?? 0;
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          finish(chars.join(''));
          return;
        }
        if (ch === '\u0003') {
          finish('', new Error('Password entry aborted by user.'));
          return;
        }
        if (ch === '\u0008' || ch === '\u007f') {
          if (chars.length > 0) {
            chars.pop();
            stdout.write('\b \b');
          }
          continue;
        }
        if (code >= 0x20) {
          chars.push(ch);
          stdout.write('*');
        }
      }
    };

    stdout.write(promptLabel);
    stdin.setEncoding?.('utf8');
    stdin.setRawMode?.(true);
    stdin.resume?.();
    stdin.on('data', onData);
  });
}

export async function promptConfirmedPassword(
  stdin: MaskedInputStream = process.stdin,
  stdout: MaskedOutputStream = process.stdout,
): Promise<string> {
  const first = await readMaskedPassword(
    'Enter initial ADMIN password (input masked): ',
    stdin,
    stdout,
  );
  const parsedFirst = adminPasswordSchema.safeParse(first);
  if (!parsedFirst.success) {
    throw new Error(
      parsedFirst.error.issues[0]?.message ?? 'Invalid admin password.',
    );
  }

  const second = await readMaskedPassword(
    'Confirm initial ADMIN password (input masked): ',
    stdin,
    stdout,
  );
  if (first !== second) {
    throw new Error('Passwords do not match. Aborting.');
  }

  return parsedFirst.data;
}

async function defaultDatabaseAdapter(): Promise<SeedDatabaseAdapter> {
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

export async function runSeedAdmin(
  options: RunSeedAdminOptions = {},
): Promise<number> {
  const argv = new Set(options.argv ?? process.argv.slice(2));
  const envMap = options.env ?? process.env;
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const log = options.log ?? ((msg: string) => console.log(msg));
  const errorLog = options.errorLog ?? ((msg: string) => console.error(msg));

  const hasExecuteFlag = argv.has('--execute');
  const hasConfirmFlag = argv.has('--confirm-admin-bootstrap');
  const execute = hasExecuteFlag && hasConfirmFlag;
  const promptPasswordFlag = argv.has('--prompt-password');

  const db = await (options.getDatabase ?? defaultDatabaseAdapter)();

  const adminCount = await db.usersCollection.countDocuments({ role: 'ADMIN' });
  const rawEmail = envMap.ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const emailValidForCheck = z.string().email().safeParse(rawEmail).success;
  const requestedEmailExists = emailValidForCheck
    ? Boolean(
        await db.usersCollection.findOne(
          { email: rawEmail },
          { projection: { _id: 1 } },
        ),
      )
    : null;

  log(`Mode: ${execute ? 'EXECUTE' : 'DRY-RUN (read-only)'}`);
  log(`Database: ${db.databaseName}`);
  log(`Current ADMIN count: ${adminCount}`);
  log(
    emailValidForCheck
      ? `Requested email already exists: ${String(requestedEmailExists)}`
      : 'Requested email already exists: (ADMIN_EMAIL not provided or invalid)',
  );

  if (!execute) {
    if (hasExecuteFlag !== hasConfirmFlag) {
      log(
        'Both --execute and --confirm-admin-bootstrap are required to write. Exiting without database changes.',
      );
    }
    log(
      'DRY-RUN complete. To execute on this target database, run: npm.cmd run seed:admin -- --prompt-password --execute --confirm-admin-bootstrap',
    );
    return 0;
  }

  if (adminCount > 0) {
    log('Initial ADMIN already exists. Bootstrap aborted.');
    return 0;
  }

  const parsedMeta = adminMetaSchema.safeParse({
    name: envMap.ADMIN_NAME,
    email: envMap.ADMIN_EMAIL,
    phone: envMap.ADMIN_PHONE?.trim() || undefined,
  });

  if (!parsedMeta.success) {
    errorLog(
      `Invalid bootstrap configuration: ${parsedMeta.error.issues.map((i) => i.message).join('; ')}`,
    );
    return 1;
  }

  const normalizedEmail = parsedMeta.data.email.toLowerCase();
  const existingEmail = await db.usersCollection.findOne(
    { email: normalizedEmail },
    { projection: { _id: 1 } },
  );
  if (existingEmail) {
    errorLog(
      `Cannot bootstrap ADMIN: email ${normalizedEmail} is already registered.`,
    );
    return 1;
  }

  let rawPassword = '';
  if (promptPasswordFlag || !envMap.ADMIN_PASSWORD) {
    try {
      rawPassword = await promptConfirmedPassword(stdin, stdout);
    } catch (err) {
      errorLog(err instanceof Error ? err.message : 'Password prompt failed.');
      return 1;
    }
  } else {
    log(
      'Note: prefer --prompt-password over ADMIN_PASSWORD env var to avoid shell command history exposure.',
    );
    const parsedEnvPass = adminPasswordSchema.safeParse(envMap.ADMIN_PASSWORD);
    if (!parsedEnvPass.success) {
      errorLog(
        parsedEnvPass.error.issues[0]?.message ?? 'Invalid ADMIN_PASSWORD.',
      );
      return 1;
    }
    rawPassword = parsedEnvPass.data;
  }

  const now = new Date();
  const hashedPassword = await hashPassword(rawPassword);
  rawPassword = '';
  const userId = new mongoose.Types.ObjectId();

  await db.usersCollection.insertOne({
    _id: userId,
    name: parsedMeta.data.name,
    email: normalizedEmail,
    emailVerified: true,
    phone: parsedMeta.data.phone ?? null,
    image: null,
    role: 'ADMIN',
    isActive: true,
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
  } catch (error) {
    await db.usersCollection.deleteOne({ _id: userId }).catch(() => undefined);
    throw error;
  }

  log(`Initial ADMIN created successfully for ${normalizedEmail}`);
  return 0;
}

const isMainEntry =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainEntry) {
  runSeedAdmin()
    .then((code) => {
      if (code !== 0) process.exitCode = code;
    })
    .catch((error) => {
      console.error(
        'Admin bootstrap failed:',
        error instanceof Error ? error.message : 'Unknown error',
      );
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => undefined);
      }
    });
}
