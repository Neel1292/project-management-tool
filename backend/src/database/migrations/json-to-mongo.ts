import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

import { config } from "../../config";
import { closeMongo, connectMongo, requireMongoDb } from "../../config/mongo";
import { openSecret, vaultAad } from "../../domain/crypto";
import { getMasterKey } from "../../domain/masterKey";
import type { Database } from "../../store/store";
import { migrate, SCHEMA_VERSION } from "../../store/store";
import { COLLECTIONS } from "../collections";
import { ensureIndexes } from "../bootstrap";
import { disassemble, hydrateFromMongo, replaceAll, type StoredPayloadValue } from "../persist";

/**
 * JSON → MongoDB importer and verifier (migration Phase 4).
 *
 * ## What it does
 *
 * Reads the existing JSON datastore (`DATA_DIR/worksphere.json` +
 * `vault-payloads.json`) **read-only** and makes MongoDB match it exactly. It
 * reuses Phase 3's `disassemble()` — the same translation the running app
 * writes with — so the imported layout is byte-identical to what a live server
 * would produce. No second, divergent schema.
 *
 * ## Why a full-replace, not a batched merge
 *
 * The migration plan sketched batching (500/doc) + a resume checkpoint, sized
 * for a large dataset. This datastore is a single ~16 KB JSON document (hundreds
 * of records), so one transactional full-replace (`replaceAll`) is simpler,
 * exactly correct, and idempotent: running it twice yields the same result.
 * Batching would add machinery with no benefit at this scale. If the dataset
 * ever grows to millions of documents, revisit this with chunked bulk writes.
 *
 * ## The JSON files are never modified
 *
 * That is the rollback guarantee: the importer only *reads* JSON, so the files
 * remain a restorable artifact for the whole rollback window. Unsetting
 * `MONGODB_URI` returns the app to them with no data restore.
 *
 * ## Usage
 *
 * ```
 * npm run migrate:mongo -- --dry-run   # report what would be imported; writes nothing
 * npm run migrate:mongo                # import (idempotent; JSON untouched)
 * npm run migrate:mongo -- --verify    # prove Mongo matches the JSON source
 * ```
 */

/** The parsed source datastore. */
interface Source {
  database: Database;
  payloads: Map<string, StoredPayloadValue>;
}

/**
 * Read the JSON datastore without touching it on disk.
 *
 * Deliberately *not* `store.loadData()`, which migrates and rewrites the file in
 * place — an importer must leave the rollback artifact byte-for-byte intact.
 */
function readSource(): Source {
  const dataFile = path.join(config.dataDir, "worksphere.json");
  const payloadFile = path.join(config.dataDir, "vault-payloads.json");

  if (!fs.existsSync(dataFile)) {
    throw new Error(`No datastore at ${dataFile}. Nothing to import.`);
  }

  const database = JSON.parse(fs.readFileSync(dataFile, "utf8")) as Database;

  // Bring an older file forward *in memory only*. `store.loadData()` does the
  // same migrations and then rewrites the file — an importer must leave the
  // rollback artifact byte-for-byte intact (see above), so it runs the steps
  // without the write. Without this a pre-v4 file would reach `disassemble()`
  // missing its v4 collections.
  if (
    typeof database.schemaVersion === "number" &&
    database.schemaVersion > 0 &&
    database.schemaVersion < SCHEMA_VERSION
  ) {
    database.schemaVersion = migrate(
      database as unknown as Record<string, unknown>,
      database.schemaVersion,
      SCHEMA_VERSION,
    );
  }

  let payloadRecord: Record<string, StoredPayloadValue> = {};
  if (fs.existsSync(payloadFile)) {
    payloadRecord = JSON.parse(fs.readFileSync(payloadFile, "utf8")) as Record<
      string,
      StoredPayloadValue
    >;
  }

  return { database, payloads: new Map(Object.entries(payloadRecord)) };
}

/** Per-collection counts derived from the source, for reporting. */
function sourceCounts(source: Source): Map<string, number> {
  const docs = disassemble(source.database);
  const counts = new Map<string, number>();
  for (const [collection, list] of docs) counts.set(collection, list.length);
  counts.set(COLLECTIONS.vaultPayloads, source.payloads.size);
  return counts;
}

/**
 * Report data-quality problems the write would trip over, without writing.
 *
 * The full-replace relies on unique indexes (`users.email`, `projects.key`, …)
 * to be authoritative. A duplicate in the source would make `insertMany` fail
 * mid-transaction, so it is far nicer to surface it here, before any write.
 */
function findSourceProblems(source: Source): string[] {
  const problems: string[] = [];
  const seen = (label: string, values: (string | undefined)[]) => {
    const dupes = values
      .filter((v): v is string => !!v)
      .filter((v, i, arr) => arr.indexOf(v) !== i);
    for (const dupe of new Set(dupes)) problems.push(`duplicate ${label}: ${dupe}`);
  };

  seen(
    "user email",
    source.database.users.map((u) => u.email?.toLowerCase()),
  );
  seen(
    "project key",
    source.database.projects.map((p) => p.key),
  );
  seen(
    "task key",
    source.database.tasks.map((t) => t.key),
  );
  return problems;
}

/* -------------------------------------------------------------------------- */
/* Commands                                                                    */
/* -------------------------------------------------------------------------- */

async function dryRun(source: Source): Promise<void> {
  const counts = sourceCounts(source);
  console.log("\n[dry-run] source datastore — nothing will be written\n");
  let total = 0;
  for (const [collection, count] of [...counts].sort()) {
    console.log(`  ${collection.padEnd(28)} ${String(count).padStart(6)}`);
    total += count;
  }
  console.log(`  ${"TOTAL documents".padEnd(28)} ${String(total).padStart(6)}`);

  const problems = findSourceProblems(source);
  if (problems.length > 0) {
    console.log("\n[dry-run] problems that would abort the import:");
    for (const p of problems) console.log(`  ! ${p}`);
    process.exitCode = 1;
  } else {
    console.log("\n[dry-run] no duplicate-key problems found.");
  }
}

async function runImport(source: Source): Promise<void> {
  const problems = findSourceProblems(source);
  if (problems.length > 0) {
    console.error("[import] refusing to write — the source has duplicate keys:");
    for (const p of problems) console.error(`  ! ${p}`);
    process.exitCode = 1;
    return;
  }

  await connectMongo();
  await ensureIndexes();
  await replaceAll(source.database, source.payloads);

  const counts = sourceCounts(source);
  console.log(`[import] wrote to mongodb (db "${process.env.MONGO_DB_NAME || "derived"}"):`);
  for (const [collection, count] of [...counts].sort()) {
    console.log(`  ${collection.padEnd(28)} ${String(count).padStart(6)}`);
  }
  console.log("[import] done. The JSON files were not modified.");
}

/**
 * Prove Mongo holds exactly what the JSON source holds.
 *
 * The strongest check is a full re-hydration: read every collection back,
 * `assemble()` it, and deep-compare against the source `Database`. On top of
 * that we run explicit checks whose failures read clearly (counts, referential
 * integrity, and — the security-critical one — that every vault payload still
 * decrypts and none is plaintext).
 */
async function runVerify(source: Source): Promise<void> {
  await connectMongo();

  const { database: fromMongo, payloads: mongoPayloads } = await hydrateFromMongo();

  /* 1. Counts per collection. */
  const expected = sourceCounts(source);
  const actual = new Map<string, number>();
  const db = requireMongoDb();
  for (const collection of Object.values(COLLECTIONS)) {
    actual.set(collection, await db.collection(collection).countDocuments());
  }

  let failures = 0;
  const fail = (msg: string) => {
    failures += 1;
    console.error(`  ✗ ${msg}`);
  };
  const pass = (msg: string) => console.log(`  ✓ ${msg}`);

  console.log("\n[verify] counts (source → mongo)");
  for (const [collection, want] of [...expected].sort()) {
    const got = actual.get(collection) ?? 0;
    if (want !== got) fail(`${collection}: expected ${want}, found ${got}`);
  }
  if (failures === 0) pass("every collection count matches the source");

  /* 2. Full document round-trip. */
  try {
    assert.deepEqual(fromMongo, source.database);
    pass("re-hydrated database deep-equals the JSON source");
  } catch (error) {
    fail(`re-hydrated database differs from the JSON source:\n${(error as Error).message}`);
  }

  /* 3. Payload map round-trip. */
  try {
    assert.deepEqual(mongoPayloads, source.payloads);
    pass("vault payload map matches the source");
  } catch {
    fail("vault payload map differs from the source");
  }

  /* 4. Referential integrity. */
  const projectIds = new Set(fromMongo.projects.map((p) => p.id));
  const userIds = new Set(fromMongo.users.map((u) => u.id));
  const orphanTasks = fromMongo.tasks.filter((t) => !projectIds.has(t.projectId));
  const orphanAssignments = fromMongo.projectRoleAssignments.filter(
    (a) => !projectIds.has(a.projectId) || !userIds.has(a.userId),
  );
  if (orphanTasks.length > 0) fail(`${orphanTasks.length} task(s) reference a missing project`);
  else pass("every task references an existing project");
  if (orphanAssignments.length > 0)
    fail(`${orphanAssignments.length} role assignment(s) reference a missing project/user`);
  else pass("every project role assignment resolves");

  /* 5. Vault payloads decrypt through the new read path, and none is plaintext. */
  const { key: masterKey } = getMasterKey();
  let decrypted = 0;
  let plaintext = 0;
  for (const [key, payload] of mongoPayloads) {
    if (typeof payload === "string") {
      plaintext += 1;
      continue;
    }
    const [scope, vaultId] = key.split("::");
    try {
      openSecret(payload, masterKey, vaultAad(scope, vaultId));
      decrypted += 1;
    } catch (error) {
      fail(`payload ${key} failed to decrypt: ${(error as Error).message}`);
    }
  }
  if (plaintext > 0) fail(`${plaintext} vault payload(s) stored as plaintext`);
  else pass(`all ${decrypted} vault payload(s) decrypt; zero plaintext`);

  /* 6. Passwords are hashes, never plaintext. */
  const plainPasswords = fromMongo.users.filter(
    (u) => !fromMongo.credentials[u.id]?.passwordHash?.startsWith("scrypt$"),
  );
  if (plainPasswords.length > 0)
    fail(`${plainPasswords.length} user(s) lack a scrypt password hash`);
  else pass("every user credential is a scrypt hash");

  console.log(
    failures === 0
      ? "\n[verify] PASSED — MongoDB matches the JSON source.\n"
      : `\n[verify] FAILED — ${failures} problem(s).\n`,
  );
  if (failures > 0) process.exitCode = 1;
}

/* -------------------------------------------------------------------------- */
/* CLI                                                                         */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const source = readSource();

  try {
    if (args.includes("--dry-run")) {
      await dryRun(source);
    } else if (args.includes("--verify")) {
      await runVerify(source);
    } else {
      await runImport(source);
    }
  } finally {
    await closeMongo();
  }
}

main().catch((error) => {
  console.error(`[migrate:mongo] ${(error as Error).message}`);
  process.exit(1);
});
