import { INDEXES, type IndexDeclaration } from "./indexes";
import { COLLECTIONS } from "./collections";
import { mongoConnected, requireMongoDb } from "../config/mongo";

/**
 * Database bootstrap — runs once on boot, after the connection is open.
 *
 * Its only job right now is to create indexes. It is deliberately a separate
 * step from `connectMongo()` so that "open a socket" and "prepare the schema"
 * stay two reviewable operations, and so later boot-time work (validating the
 * schema version, running pending migrations) has an obvious home.
 *
 * ## Idempotent by construction
 *
 * `createIndex` with the same name and options is a no-op, so bootstrap is safe
 * to run on every start. Each declaration carries an explicit `name` (see
 * `indexes.ts`) precisely so a re-run matches the existing index instead of
 * trying to create a second one.
 *
 * A `unique` index that cannot be built — because existing documents already
 * violate it (two users with one email, say) — is a **hard failure**. We let it
 * throw rather than logging a warning: the uniqueness guarantee is the whole
 * point, and a boot that continues without it has quietly lost the guarantee.
 */

/** Result summary, surfaced in the boot log. */
export interface BootstrapResult {
  /** How many index declarations were processed. */
  indexesDeclared: number;
  /** Names of the indexes that already existed (createIndex was a no-op). */
  alreadyPresent: string[];
  /** Names of indexes created on this boot. */
  created: string[];
}

/** Convert a declaration into the driver's `IndexesOptions` shape. */
function toIndexOptions(index: IndexDeclaration) {
  return {
    name: index.name,
    unique: index.unique ?? false,
    ...(index.expireAfterSeconds !== undefined
      ? { expireAfterSeconds: index.expireAfterSeconds }
      : {}),
  };
}

/**
 * Create every declared index. Throws if a unique index cannot be built.
 *
 * Must be called after `connectMongo()`; returns `null` in file-store mode so
 * the caller can skip it without branching.
 */
export async function ensureIndexes(): Promise<BootstrapResult | null> {
  if (!mongoConnected()) return null;

  const db = requireMongoDb();
  const created: string[] = [];
  const alreadyPresent: string[] = [];

  for (const index of INDEXES) {
    const collection = db.collection(index.collection);

    // `listIndexes` tells us whether this exact name already exists, so the boot
    // log can distinguish "created" from "was already there".
    //
    // On a *fresh* database the collection does not exist yet and this throws
    // `NamespaceNotFound` (code 26). That is not an error condition — it simply
    // means nothing exists yet — so we treat it as "no prior indexes".
    let existedBefore = false;
    try {
      const existing = await collection.indexes();
      existedBefore = existing.some((spec) => spec.name === index.name);
    } catch (error) {
      if ((error as { code?: number }).code !== 26) throw error;
    }

    // `createIndex` itself is idempotent and creates the collection if needed —
    // we only called listIndexes above to report accurately, not to decide.
    await collection.createIndex(index.key, toIndexOptions(index));

    if (existedBefore) alreadyPresent.push(index.name);
    else created.push(index.name);
  }

  return { indexesDeclared: INDEXES.length, alreadyPresent, created };
}

/**
 * Verify the schema-critical unique indexes actually exist and are unique.
 *
 * Exposed for the migration verifier and tests: after a JSON→Mongo import we
 * want positive confirmation that `users.email`, `auth_sessions.tokenHash` and
 * the other uniqueness guarantees are in force — not merely that `createIndex`
 * was called without throwing.
 */
export async function assertCriticalIndexes(): Promise<string[]> {
  const db = requireMongoDb();
  const missing: string[] = [];

  const critical = INDEXES.filter((index) => index.unique);
  for (const index of critical) {
    let match: { unique?: boolean } | undefined;
    try {
      const specs = await db.collection(index.collection).indexes();
      match = specs.find((spec) => spec.name === index.name);
    } catch (error) {
      // NamespaceNotFound (26) on a fresh DB means the index is definitively
      // absent, which the `!match` check below already reports. Anything else
      // (e.g. auth) is a real failure and should propagate.
      if ((error as { code?: number }).code !== 26) throw error;
    }
    if (!match || match.unique !== true) missing.push(`${index.collection}.${index.name}`);
  }

  return missing;
}

/** Collection names, re-exported so bootstrap callers need one import. */
export { COLLECTIONS };
