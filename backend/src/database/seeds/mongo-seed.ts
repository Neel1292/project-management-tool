import type { Document } from "mongodb";

import { requireMongoDb } from "../../config/mongo";
import { ALL_COLLECTION_NAMES, COLLECTIONS } from "../collections";
import { COMMON_VAULT_SCOPE, payloadKey, sealFor } from "../payloads";
import { disassemble } from "../persist";
import { countWhere, withTransaction } from "../repositories/repo";
import { getMeta } from "../repositories/appConfig";
import { buildSeed } from "./fixtures";
import { config } from "../../config";
import { assertAutoSeedAllowed, assertManualResetAllowed } from "./seed-policy";

/**
 * Writing the fixtures into MongoDB.
 *
 * Two callers, one writer:
 *
 *   - **boot** — `seedIfEmpty()` mirrors what a fresh JSON file used to do:
 *     an empty database gets the Phase 1–20 fixtures on first start;
 *   - **tests / `reset-data`** — `resetDatabase()` wipes every collection and
 *     writes the fixtures fresh, which is how each test file gets a known
 *     starting point (via `harness.ts`).
 *
 * Both funnel through the same code so "what boot seeds" and "what tests reset
 * to" can never drift apart.
 *
 * The whole write runs in **one transaction**: a seed that failed half-way
 * would otherwise leave, say, users without credentials — and the next boot
 * would see users and skip the seed, preserving the broken state forever.
 */

/** Builds the `vault_payloads` documents from the plaintext fixture secrets. */
function buildPayloadDocs(
  database: ReturnType<typeof buildSeed>["database"],
  projectPayloads: Record<string, string>,
  commonPayloads: Record<string, string>,
): Document[] {
  const docs: Document[] = [];

  // Project fixtures: the owning project comes from the item's metadata row.
  for (const [vaultId, value] of Object.entries(projectPayloads)) {
    const projectId = database.vaultItems.find((item) => item.id === vaultId)?.projectId;
    if (!projectId) continue; // fixture without an owner — nothing to attach it to
    docs.push({
      _id: payloadKey(projectId, vaultId),
      payload: sealFor(projectId, vaultId, value),
    });
  }

  // Common Vault fixtures belong to no project, so they are sealed under the
  // `common` scope — their AAD differs from every project's, which is what
  // stops a common secret from being opened inside a project vault.
  for (const [vaultId, value] of Object.entries(commonPayloads)) {
    docs.push({
      _id: payloadKey(COMMON_VAULT_SCOPE, vaultId),
      payload: sealFor(COMMON_VAULT_SCOPE, vaultId, value),
    });
  }

  return docs;
}

/**
 * Seeds an empty database from the fixtures. Returns true when it seeded.
 *
 * "Empty" matches the old file-mode rule exactly: no meta document
 * (`schemaVersion === 0`) **and** no users. A database that has been used and
 * later lost all of its users is *not* reseeded — wiping a workspace because
 * it happens to be empty would be data loss, not recovery.
 */
export async function seedIfEmpty(): Promise<boolean> {
  const meta = await getMeta();
  const users = await countWhere(COLLECTIONS.users);
  if (meta.schemaVersion !== 0 || users > 0) return false;

  // Never create demo identities on a fresh production database.
  assertAutoSeedAllowed(config.nodeEnv);
  await resetDatabase();
  return true;
}

/**
 * Clears every collection and writes the fixtures — the whole datastore in
 * one transaction. Used by boot on an empty database, by `reset-data`, and by
 * the test harness before each test file.
 */
export async function resetDatabase(): Promise<void> {
  assertManualResetAllowed(config.nodeEnv);
  const { database, vaultPayloads, commonVaultPayloads } = buildSeed();
  const docsByCollection = disassemble(database);
  const payloadDocs = buildPayloadDocs(database, vaultPayloads, commonVaultPayloads);
  const db = requireMongoDb();

  await withTransaction(async (session) => {
    // Clear first: `resetDatabase` means "exactly these fixtures, nothing else".
    for (const name of ALL_COLLECTION_NAMES) {
      await db.collection(name).deleteMany({}, { session });
    }
    for (const [name, docs] of docsByCollection) {
      if (docs.length > 0) await db.collection(name).insertMany(docs, { session });
    }
    if (payloadDocs.length > 0) {
      await db.collection(COLLECTIONS.vaultPayloads).insertMany(payloadDocs, { session });
    }
  });
}
