import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let memoryServer: MongoMemoryServer | undefined;

/**
 * Connects mongoose to a throwaway database.
 * Uses MONGODB_TEST_URI when set (e.g. a local Docker mongo),
 * otherwise starts an in-memory MongoDB via mongodb-memory-server.
 */
export const connect = async () => {
  let uri = process.env.MONGODB_TEST_URI;
  if (!uri) {
    memoryServer = await MongoMemoryServer.create();
    uri = memoryServer.getUri();
  }
  await mongoose.connect(uri, { dbName: `user-service-test-${process.pid}` });
  // make sure the unique email index exists before tests rely on it
  await mongoose.connection.syncIndexes();
};

export const clear = async () => {
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
};

export const disconnect = async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await memoryServer?.stop();
};
