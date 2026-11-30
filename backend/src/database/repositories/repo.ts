import type { ClientSession, Document, Filter, FindOptions, UpdateFilter, UpdateResult } from "mongodb";

import { requireMongoClient, requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import { applyTtlDates, docsToRecords, recordsToDocs, toStoredValue } from "../translate";

/**
 * The generic repository — async CRUD over one collection, for every service.
 *
 * ## Why a generic layer instead of a class per collection
 *
 * Most collections are plain lists of records: find with a filter, insert,
 * update a few fields, delete. Encoding that once here means the 17 services
 * contain *domain* logic (permissions, counters, audits) and almost no
 * datastore plumbing. The few collections with real structure — users
 * (embedded credentials), tasks (extracted comments), `app_config` (named
 * singletons) — get a thin entity repository on top of these primitives
 * (`database/repositories/`).
 *
 * ## The two rules every function here follows
 *
 *  1. **Records in, records out.** Callers never see `_id` or BSON dates:
 *     `translate.ts` converts on the way in and on the way out, so a service
 *     works with the same shapes the API returns.
 *  2. **Every write takes an optional `ClientSession`.** Most callers omit it;
 *     signup passes one so its user + organization + token land in a single
 *     transaction (the signed-off atomicity control). One signature serves both.
 */

/**
 * The document shape this app stores: a **string** `_id` (mirroring the
 * record's `id`) plus arbitrary fields.
 *
 * The explicit `_id?: string` matters: the driver's `Filter<T>` derives the
 * `_id` condition type via `InferIdType`, which falls back to `ObjectId`
 * whenever it cannot infer a concrete type — an index signature's `any`
 * counts as "unknown" and lands on `ObjectId`, failing every one of our
 * string-keyed filters. Naming the type pins it to `string`, which is what
 * `recordsToDocs` actually writes.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDoc = { [key: string]: any; _id?: string };

/** A query filter over `AnyDoc` — what every read helper accepts. */
export type DocFilter = Filter<AnyDoc>;

/** A collection typed with this app's document shape. */
function col(name: CollectionName) {
  return requireMongoDb().collection<AnyDoc>(name);
}

/**
 * A collection name as used by `COLLECTIONS` (the *value*, e.g.
 * `"task_comments"` — not the key). A typo is a compile error.
 */
export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

/**
 * Escapes a string for use inside a regular expression.
 *
 * Email and project-key lookups are case-insensitive *exact* matches built as
 * `^<value>$` regexes; without escaping, `user+tag@example.com` would treat `+`
 * as a quantifier and match the wrong rows.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Runs `fn` inside a MongoDB transaction and commits on success.
 *
 * Transactions require a replica set (`mongod --replSet rs0` — which is how
 * this project's server runs). On a standalone server the driver refuses with
 * "Transaction numbers are only allowed on a replica set member or mongos";
 * we rethrow that with a diagnosis rather than silently degrading to
 * non-atomic writes, because the caller (signup) depends on atomicity as a
 * security control.
 */
export async function withTransaction<T>(
  fn: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const client = requireMongoClient();
  try {
    const result = await client.withSession((session) =>
      session.withTransaction(() => fn(session)),
    );
    return result as T;
  } catch (error) {
    const message = (error as Error).message;
    if (message.includes("Transaction numbers are only allowed")) {
      throw new Error(
        "MongoDB transactions require a replica set. Start the server with " +
          "`mongod --dbpath <path> --replSet rs0` (see docs/MEMORY.md). " +
          `Original error: ${message}`,
      );
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Every record in a collection, optionally filtered. Fetch-all + JS sort by design (paging is Phase 7).
 */
export async function findAll<T = AnyDoc>(
  name: CollectionName,
  filter: DocFilter = {},
  options?: FindOptions,
): Promise<T[]> {
  const docs = await col(name).find(filter, options).toArray();
  return docsToRecords(name, docs as unknown as Document[]) as T[];
}

/** One record by its id, or `null`. */
export async function findById<T = AnyDoc>(
  name: CollectionName,
  id: string,
): Promise<T | null> {
  const doc = await col(name).findOne({ _id: id });
  return doc ? (docsToRecords(name, [doc as unknown as Document])[0] as T) : null;
}

/** The first record matching `filter`, or `null`. */
export async function findOneWhere<T = AnyDoc>(
  name: CollectionName,
  filter: DocFilter,
): Promise<T | null> {
  const doc = await col(name).findOne(filter);
  return doc ? (docsToRecords(name, [doc as unknown as Document])[0] as T) : null;
}

/** How many records match (default: all). */
export async function countWhere(
  name: CollectionName,
  filter: DocFilter = {},
): Promise<number> {
  return col(name).countDocuments(filter);
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

/** Inserts one record. Its `id` becomes `_id`; records without an `id` get a content-hash `_id`. */
export async function insertRecord(
  name: CollectionName,
  record: Record<string, unknown>,
  session?: ClientSession,
): Promise<void> {
  const [doc] = recordsToDocs(name, [record]);
  await col(name).insertOne(doc, { session });
}

/** Inserts many records in one round trip (seed, bulk fixtures). */
export async function insertManyRecords(
  name: CollectionName,
  records: readonly Record<string, unknown>[],
  session?: ClientSession,
): Promise<void> {
  if (records.length === 0) return;
  const docs = recordsToDocs(name, records);
  await col(name).insertMany(docs, { session });
}

/**
 * Applies a partial update to one record by id.
 *
 * `changes` mirrors the old object-mutation pattern: set the fields you want
 * to change, and set a field to `undefined` to **clear it** (the driver would
 * otherwise store `null`, which the API would then return as `null` where the
 * shared types say the field is absent). TTL fields (`expiresAt`) are converted
 * to BSON dates automatically.
 *
 * Returns the driver's update result so a caller can tell whether the filter
 * matched anything — the single-use token spend depends on that.
 */
export async function updateRecord(
  name: CollectionName,
  id: string,
  changes: Record<string, unknown>,
  session?: ClientSession,
): Promise<UpdateResult<Document>> {
  return applyChanges(name, { _id: id }, changes, session, false);
}

/** Same as `updateRecord`, but every matching record (e.g. "mark all read"). */
export async function updateWhere(
  name: CollectionName,
  filter: DocFilter,
  changes: Record<string, unknown>,
  session?: ClientSession,
): Promise<UpdateResult<Document>> {
  return applyChanges(name, filter, changes, session, true);
}

async function applyChanges(
  name: CollectionName,
  filter: DocFilter,
  changes: Record<string, unknown>,
  session: ClientSession | undefined,
  many: boolean,
): Promise<UpdateResult<Document>> {
  const set: Document = {};
  const unset: Document = {};
  for (const [field, value] of Object.entries(changes)) {
    if (value === undefined) unset[field] = "";
    else set[field] = toStoredValue(name, field, value);
  }

  const update: UpdateFilter<AnyDoc> = {};
  if (Object.keys(set).length > 0) update.$set = set;
  if (Object.keys(unset).length > 0) update.$unset = unset;
  if (Object.keys(update).length === 0) {
    return { modifiedCount: 0 } as unknown as UpdateResult<Document>;
  }

  const collection = col(name);
  if (many) return collection.updateMany(filter, update, { session });
  return collection.updateOne(filter, update, { session });
}

/** Deletes one record by id. */
export async function deleteRecord(
  name: CollectionName,
  id: string,
  session?: ClientSession,
): Promise<void> {
  await col(name).deleteOne({ _id: id }, { session });
}

/**
 * Appends `value` to an array field **only if it is not already there**.
 *
 * The `$addToSet` equivalent of "push if missing" — used when membership lists
 * (`project.memberIds`, `user.projectIds`) are maintained from two directions
 * and must converge on the same row without a read-modify-write race.
 */
export async function addToSet(
  name: CollectionName,
  filter: DocFilter,
  field: string,
  value: unknown,
  session?: ClientSession,
): Promise<void> {
  const update: UpdateFilter<AnyDoc> = { $addToSet: { [field]: value } };
  await col(name).updateMany(filter, update, { session });
}

/**
 * Removes `value` from an array field **if present** (the counterpart of
 * `addToSet`).
 *
 * `$pull` rather than read-filter-write: membership lists are written from
 * several directions, and pulling in one round trip cannot race with another
 * writer the way "read the array, filter it, write it back" can.
 */
export async function removeFromSet(
  name: CollectionName,
  filter: DocFilter,
  field: string,
  value: unknown,
  session?: ClientSession,
): Promise<void> {
  // MongoDB types $pull against statically known array-element types. This
  // generic repository receives the array field name and element dynamically;
  // the caller is responsible for providing a valid array membership field.
  const update = { $pull: { [field]: value } } as unknown as UpdateFilter<AnyDoc>;
  await col(name).updateMany(filter, update, { session });
}

/** Deletes every record matching `filter`. */
export async function deleteWhere(
  name: CollectionName,
  filter: DocFilter,
  session?: ClientSession,
): Promise<void> {
  await col(name).deleteMany(filter, { session });
}

/**
 * Replaces (or creates) the record with this exact `_id`.
 *
 * Used for documents keyed by something other than a generated id: the
 * `app_config` singletons (`_id: "permissionMatrix"`), per-user daily
 * summaries (`_id: userId`), and vault payloads (`_id: "proj::vault"`).
 * A record that carries its own `id` keeps it (mirrored into `_id`); a record
 * without one is stored without an invented `id`, exactly as `assemble`
 * reads it back.
 */
export async function replaceRecord(
  name: CollectionName,
  id: string,
  record: Record<string, unknown>,
  session?: ClientSession,
): Promise<void> {
  const doc: Document = { ...record };
  delete doc._id;
  // Same rule as `recordsToDocs`: `undefined` never reached the JSON file, so
  // it must not become a BSON `null` here either.
  for (const key of Object.keys(doc)) {
    if (doc[key] === undefined) delete doc[key];
  }
  doc._id = id;
  await col(name).replaceOne(
    { _id: id },
    applyTtlDates(name, doc) as AnyDoc,
    { upsert: true, session },
  );
}
