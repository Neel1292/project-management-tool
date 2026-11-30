import { MongoClient, type Db, type Document } from "mongodb";

import { config } from "../config";
import { COLLECTIONS } from "../database/collections";

/**
 * MongoDB connection — the only place a `MongoClient` is created.
 *
 * ## One client, reused
 *
 * The driver is designed for a single long-lived `MongoClient` per process: it
 * maintains a connection pool internally and reuses sockets. Creating a client
 * per request would exhaust the pool and defeat the point. So this module keeps
 * a module-level client and exposes `connectMongo()` / `getMongoDb()` /
 * `closeMongo()`.
 *
 * ## Synchronous store in front of an async driver
 *
 * The rest of the app reads the datastore through the **synchronous** `getDb()`
 * in `store/store.ts`. The Mongo driver is async. The bridge between the two is
 * hydration-at-boot: `connectMongo()` loads every collection into the in-memory
 * document *before* the first `getDb()` runs (see `index.ts` boot order). After
 * hydration, synchronous reads hit memory; writes go back to Mongo through the
 * repositories.
 *
 * ## Failing loudly
 *
 * If `MONGODB_URI` is set but Mongo is unreachable, we do **not** silently fall
 * back to an empty file store — that would present an empty database as a valid
 * one and lose data invisibly. `connectMongo()` throws, the boot aborts, and the
 * operator sees a real error.
 */

let client: MongoClient | null = null;
let db: Db | null = null;

/** True once `connectMongo()` has succeeded. */
export function mongoConnected(): boolean {
  return db !== null;
}

/**
 * The database name to use.
 *
 * `MONGO_DB_NAME` wins if set. Otherwise it is derived from the URI path
 * (`mongodb://host/worksphere` → `worksphere`), falling back to `worksphere`.
 * Deriving it means a developer pointing at a local server needs only the URI.
 */
function resolveDbName(): string {
  if (config.mongo.dbName) return config.mongo.dbName;
  try {
    const fromUri = new URL(config.mongo.uri).pathname.replace(/^\//, "");
    if (fromUri) return fromUri;
  } catch {
    // Unparsable URI (e.g. a replica-set list with no path) — use the default.
  }
  return "worksphere";
}

/**
 * Connect to MongoDB. Throws if the URI is set but the server is unreachable.
 *
 * No-op (returns false) when `MONGODB_URI` is empty, because that means the app
 * is running in file-store mode.
 */
export async function connectMongo(): Promise<boolean> {
  if (!config.mongo.uri) return false;
  if (db) return true;

  client = new MongoClient(config.mongo.uri, {
    maxPoolSize: config.mongo.maxPoolSize,
    serverSelectionTimeoutMS: config.mongo.serverSelectionTimeoutMs,
  });

  try {
    await client.connect();
  } catch (error) {
    // Reset so a later retry starts clean, and surface the real cause.
    client = null;
    throw new Error(
      `MongoDB is configured (MONGODB_URI is set) but the connection failed: ${
        (error as Error).message
      }`,
    );
  }

  db = client.db(resolveDbName());
  return true;
}

/**
 * The live `Db`, or `null` in file-store mode / before `connectMongo()`.
 *
 * Repositories call this and assert non-null — they only run when Mongo is the
 * active backend.
 */
export function getMongoDb(): Db | null {
  return db;
}

/**
 * The `Db`, asserted live. Throws a clear message if called when Mongo is not
 * connected, so a repository mis-wired in file mode fails with a diagnosis
 * rather than a `null` dereference.
 */
export function requireMongoDb(): Db {
  if (!db) {
    throw new Error(
      "MongoDB is not connected. Repositories may only run when MONGODB_URI is set and connectMongo() has succeeded.",
    );
  }
  return db;
}

/**
 * The `MongoClient`, asserted live.
 *
 * Only `withTransaction` needs this (a transaction is a property of a client
 * session, not of a `Db`), so the accessor exists for that one caller rather
 * than exposing the module-level `client` freely.
 */
export function requireMongoClient(): MongoClient {
  if (!client) {
    throw new Error(
      "MongoDB is not connected. Transactions may only run when MONGODB_URI is set and connectMongo() has succeeded.",
    );
  }
  return client;
}

/**
 * A typed handle to one collection. Repositories use this instead of
 * `db.collection(name)` so the name is checked against `COLLECTIONS`.
 */
export function collection<T extends Document>(name: keyof typeof COLLECTIONS) {
  return requireMongoDb().collection<T>(COLLECTIONS[name]);
}

/** A lightweight liveness probe for the health endpoint. */
export async function mongoPing(): Promise<boolean> {
  if (!db) return false;
  try {
    await db.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

/** Close the client and clear module state. Safe to call twice. */
export async function closeMongo(): Promise<void> {
  const open = client;
  client = null;
  db = null;
  if (open) await open.close();
}

/** The database name in use (for logs / health output). */
export function mongoDbName(): string | null {
  return db ? db.databaseName : null;
}

/**
 * `Document` is the driver's base document type. Re-exported so repositories can
 * type collections without importing from `mongodb` directly everywhere.
 */
export type { Document } from "mongodb";
