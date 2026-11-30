import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";

/**
 * Test isolation. **Import this first in every test file.**
 *
 * ```ts
 *   import "../test/isolate";               // ← must be the first import
 *   import { test } from "node:test";
 *   import { openSecret } from "./crypto";
 * ```
 *
 * ## Why this file exists
 *
 * The app reads its configuration once, at import time, and keeps its
 * encryption key in process-wide module state (`domain/masterKey.ts`). A test
 * that used the real configuration would encrypt with the developer's real
 * master key and could reach the developer's real database.
 *
 * So before anything else loads, we point those modules at a throwaway
 * directory, a throwaway key — and, since Phase 6, a **throwaway database**.
 *
 * ## Why it has to be the *first* import
 *
 * JavaScript hoists imports and evaluates them in written order, so a module
 * that sets `process.env` must be written above anything that reads it. That is
 * why this file is a separate side-effect import rather than a function call —
 * a function could never run early enough.
 *
 * ## Why the database name is random
 *
 * `node --test` runs each test *file* in its own process. A per-process random
 * database name therefore gives each file a private database with no cleanup
 * logic and no chance of two files resetting each other's data. The harness
 * drops the database when the file's server closes; anything left behind is
 * named `worksphere_test_*` and is safe to drop by hand.
 */

import { setScryptCostForTesting } from "../domain/passwords";

/** Unique per process, so parallel test files never collide. */
const unique = `${process.pid}-${randomBytes(6).toString("hex")}`;
const dataDir = path.join(os.tmpdir(), `worksphere-test-${unique}`);

/**
 * Lower the scrypt work factor.
 *
 * The API runs *in this same process*, so its password hashing is also subject
 * to the production cost. A suite that signs in a few dozen times would spend
 * minutes on key derivation — all of it testing the plumbing, not the KDF. The
 * cost parameters themselves are asserted in `recoveryCodes.test.ts`, and
 * production never accepts this override.
 */
setScryptCostForTesting({ N: 1024, keyLength: 16 });

/**
 * Rate limiting is off during tests unless a test opts in.
 *
 * The limiters keep process-wide counters, so leaving them on would make every
 * test depend on the ones before it — the sixth sign-in attempt would fail
 * because the first five happened in an earlier test. Tests that specifically
 * exercise a limiter re-enable it for their own duration.
 *
 * Set before `config` is imported, because the limiter reads the flag at module
 * load time.
 */
process.env.RATE_LIMITS_ENABLED = "0";

/**
 * Fixed rather than random so that a failure is reproducible: the same test
 * always encrypts with the same key.
 */
const TEST_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");

process.env.NODE_ENV = "test";
process.env.DATA_DIR = dataDir;
process.env.SEED_PASSWORD = "TestPassword#2026";
process.env.ALLOW_DEV_LOGIN = "true";
process.env.VAULT_MASTER_KEY = TEST_MASTER_KEY;
process.env.TOTP_DRIFT_STEPS = "1";
// Keep the optional request logger quiet during tests.
process.env.WORKSPHERE_DEBUG_ROUTES = "0";

/**
 * Every test file gets its own MongoDB database.
 *
 * `node --test` runs each test *file* in its own process, so a per-process
 * random name gives each file a private database — parallel files would
 * otherwise read and reset each other's data on one shared database.
 *
 * `MONGODB_URI` defaults to the local server when the caller has not set one
 * (the suite requires MongoDB as of Phase 6; the connection fails loudly if
 * no server is reachable). Dropping the `worksphere` database is never done
 * here: tests only ever touch their own throwaway name, and the harness drops
 * it on close.
 */
if (!process.env.MONGODB_URI) {
  process.env.MONGODB_URI = "mongodb://127.0.0.1:27017";
}
process.env.MONGO_DB_NAME = `worksphere_test_${unique}`;

/** The throwaway data directory, kept for config parity (importer defaults). */
export const testDataDir = dataDir;

/**
 * The entire persisted store as a string, for "is this secret really encrypted
 * at rest?" assertions.
 *
 * Reads straight from MongoDB — every document across every collection,
 * JSON-encoded — because that is where the bytes live as of Phase 6. Without
 * this, a test like "recovery codes are never stored in plaintext" would
 * hard-code a file path and fail (ENOENT) now that the JSON file store is
 * gone. The assertion stays the same; only where the bytes come from changed.
 *
 * `file` selects a narrower read: `"vault-payloads.json"` (the payload-at-rest
 * checks) maps to the `vault_payloads` collection; anything else spans every
 * collection — either way the caller sees the live database, never a stale
 * copy.
 *
 * Indented, to match the old JSON files' formatting — tests match on shapes
 * like `"alg": "aes-256-gcm"` that only appear when pretty-printed.
 *
 * The Mongo modules are imported *lazily* inside the function: this file's job
 * is to set `process.env` before `config` is read, so it must not pull in
 * `config` at module-load time. By the time this runs, a test has already booted
 * the server and `config` is loaded correctly.
 */
export async function rawStorageText(file = "worksphere.json"): Promise<string> {
  const { mongoConnected, requireMongoDb } = await import("../config/mongo");
  if (!mongoConnected()) {
    throw new Error(
      "rawStorageText() requires a connected MongoDB — boot the test server first (startServer()).",
    );
  }
  const { COLLECTIONS } = await import("../database/collections");
  const db = requireMongoDb();
  // The payload file's counterpart is its own collection; anything else
  // spans the whole store.
  const names =
    file === "vault-payloads.json"
      ? [COLLECTIONS.vaultPayloads]
      : Object.values(COLLECTIONS);
  const docs: unknown[] = [];
  for (const name of names) {
    docs.push(...(await db.collection(name).find({}).toArray()));
  }
  return JSON.stringify(docs, null, 2);
}

/** The key the app will encrypt with. Useful when decrypting by hand. */
export const testMasterKey = TEST_MASTER_KEY;