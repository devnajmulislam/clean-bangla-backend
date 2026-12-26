import mongoose from 'mongoose';
import { env } from './env.js';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

const globalForMongoose = globalThis as unknown as {
  __cleanBanglaMongoose?: MongooseCache;
};

const cache: MongooseCache = globalForMongoose.__cleanBanglaMongoose ?? {
  conn: null,
  promise: null,
};
globalForMongoose.__cleanBanglaMongoose = cache;

const connectDB = async (): Promise<typeof mongoose> => {
  if (cache.conn && mongoose.connection.readyState === 1) {
    return cache.conn;
  }

  if (!cache.promise) {
    cache.promise = mongoose
      .connect(env.DATABASE_URL, {
        bufferCommands: false,
      })
      .then((instance) => {
        console.log('MongoDB connected successfully');
        return instance;
      })
      .catch((error) => {
        cache.promise = null;
        console.error('MongoDB connection failed');
        throw error;
      });
  }

  cache.conn = await cache.promise;
  return cache.conn;
};

export default connectDB;
