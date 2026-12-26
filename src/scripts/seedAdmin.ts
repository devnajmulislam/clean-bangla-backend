import 'dotenv/config';
import mongoose from 'mongoose';
import { z } from 'zod';
import connectDB from '../config/db.js';
import { hashPassword } from '../utils/password.js';

const bootstrapSchema = z.object({
  name: z.string().trim().min(2, 'ADMIN_NAME must be at least 2 characters'),
  email: z.string().trim().email('ADMIN_EMAIL must be a valid email address'),
  password: z
    .string()
    .min(8, 'ADMIN_PASSWORD must be at least 8 characters')
    .max(128, 'ADMIN_PASSWORD is too long'),
  phone: z
    .string()
    .trim()
    .min(6)
    .max(20)
    .optional(),
});

async function seedInitialAdmin(): Promise<void> {
  const parsed = bootstrapSchema.safeParse({
    name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
    phone: process.env.ADMIN_PHONE || undefined,
  });

  if (!parsed.success) {
    console.error(
      'Invalid bootstrap configuration:',
      parsed.error.issues.map((i) => i.message).join('; '),
    );
    process.exitCode = 1;
    return;
  }

  await connectDB();

  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('Database connection is not ready');
  }

  const usersCol = db.collection('users');
  const accountsCol = db.collection('accounts');

  const existingAdmin = await usersCol.findOne({ role: 'ADMIN' });
  if (existingAdmin) {
    console.log('Initial ADMIN already exists. Bootstrap aborted.');
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const existingEmail = await usersCol.findOne({ email: normalizedEmail });
  if (existingEmail) {
    console.error(
      `Cannot bootstrap ADMIN: email ${normalizedEmail} is already registered.`,
    );
    process.exitCode = 1;
    return;
  }

  const now = new Date();
  const hashedPassword = await hashPassword(parsed.data.password);
  const userId = new mongoose.Types.ObjectId();

  await usersCol.insertOne({
    _id: userId,
    name: parsed.data.name,
    email: normalizedEmail,
    emailVerified: true,
    phone: parsed.data.phone ?? null,
    role: 'ADMIN',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  try {
    await accountsCol.insertOne({
      _id: new mongoose.Types.ObjectId(),
      accountId: String(userId),
      providerId: 'credential',
      userId,
      password: hashedPassword,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    await usersCol.deleteOne({ _id: userId });
    throw error;
  }

  console.log(`Initial ADMIN created successfully for ${normalizedEmail}`);
}

seedInitialAdmin()
  .catch((error) => {
    console.error('Admin bootstrap failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });
