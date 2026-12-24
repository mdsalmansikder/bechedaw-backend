import { MongoClient } from "mongodb";
import { env } from "./env.js";

let client = null;
let dbInstance = null;

export const COLLECTIONS = {
  USERS: "users",
  CATEGORIES: "categories",
  LISTINGS: "listings",
  ORDERS: "orders",
  PAYMENTS: "payments",
  REVIEWS: "reviews",
  SELLER_APPLICATIONS: "sellerApplications",
  NOTIFICATIONS: "notifications",
};

/**
 * Connect to MongoDB using the native driver and ensure indexes.
 */
export async function connectDB(uri = env.mongodbUri, dbName = env.dbName) {
  if (dbInstance) return dbInstance;
  if (!uri) {
    throw new Error("MONGODB_URI is not configured");
  }

  client = new MongoClient(uri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 10000,
  });

  await client.connect();
  dbInstance = client.db(dbName);
  await ensureIndexes(dbInstance);
  return dbInstance;
}

/**
 * Return active database instance.
 */
export function getDB() {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return dbInstance;
}

/**
 * Return a typed collection handle.
 */
export function getCollection(name) {
  return getDB().collection(name);
}

/**
 * Allow injecting a test/mock DB instance in tests.
 */
export function setDBForTesting(db) {
  dbInstance = db;
}

export async function closeDB() {
  if (client) {
    await client.close();
    client = null;
    dbInstance = null;
  }
}

/**
 * Create indexes across all 8 collections.
 */
export async function ensureIndexes(db) {
  await Promise.all([
    // 1. users
    db.collection(COLLECTIONS.USERS).createIndex({ email: 1 }, { unique: true }),
    db.collection(COLLECTIONS.USERS).createIndex({ authUserId: 1 }, { unique: true, sparse: true }),
    db.collection(COLLECTIONS.USERS).createIndex({ role: 1, sellerStatus: 1 }),
    db.collection(COLLECTIONS.USERS).createIndex({ isBanned: 1 }),

    // 2. categories
    db.collection(COLLECTIONS.CATEGORIES).createIndex({ name: 1 }, { unique: true }),
    db.collection(COLLECTIONS.CATEGORIES).createIndex({ isActive: 1 }),

    // 3. listings
    db.collection(COLLECTIONS.LISTINGS).createIndex({ title: "text", description: "text" }),
    db.collection(COLLECTIONS.LISTINGS).createIndex({ status: 1, categoryId: 1, price: 1 }),
    db.collection(COLLECTIONS.LISTINGS).createIndex({ sellerId: 1, status: 1 }),
    db.collection(COLLECTIONS.LISTINGS).createIndex({ isFeatured: 1, status: 1, createdAt: -1 }),
    db.collection(COLLECTIONS.LISTINGS).createIndex({ views: -1 }),

    // 4. orders
    db.collection(COLLECTIONS.ORDERS).createIndex({ buyerId: 1, createdAt: -1 }),
    db.collection(COLLECTIONS.ORDERS).createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection(COLLECTIONS.ORDERS).createIndex({ listingId: 1, status: 1 }),
    db.collection(COLLECTIONS.ORDERS).createIndex({ status: 1, paymentStatus: 1 }),

    // 5. payments
    db.collection(COLLECTIONS.PAYMENTS).createIndex({ transactionId: 1 }, { unique: true }),
    db.collection(COLLECTIONS.PAYMENTS).createIndex({ orderId: 1, status: 1 }),
    db.collection(COLLECTIONS.PAYMENTS).createIndex({ stripeSessionId: 1 }, { sparse: true }),

    // 6. reviews
    db.collection(COLLECTIONS.REVIEWS).createIndex({ orderId: 1 }, { unique: true }),
    db.collection(COLLECTIONS.REVIEWS).createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection(COLLECTIONS.REVIEWS).createIndex({ listingId: 1, createdAt: -1 }),

    // 7. notifications
    db.collection(COLLECTIONS.NOTIFICATIONS).createIndex({ userId: 1, isRead: 1, createdAt: -1 }),

    // 8. sellerApplications
    db.collection(COLLECTIONS.SELLER_APPLICATIONS).createIndex({ userId: 1, status: 1 }),
    db.collection(COLLECTIONS.SELLER_APPLICATIONS).createIndex({ status: 1, createdAt: -1 }),
  ]);
}
