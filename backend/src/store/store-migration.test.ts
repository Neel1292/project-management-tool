import "../test/isolate";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { testDataDir } from "../test/isolate";
import { getDb, getVaultPayload, SCHEMA_VERSION } from "./store";
import { buildSeed } from "./seed";

/**
 * Schema migration — an older data file must come forward, not be discarded.
 *
 * This file exists because that path corrupted a real development datastore
 * during the Common Secret Vault work, and no test covered it: every other
 * suite starts from a fresh seed at the *current* schema version, so a broken
 * migration would never be noticed until it wiped someone's workspace.
 *
 * ## Why this test file is separate
 *
 * `node --test` gives each test *file* its own process, and the store caches
 * its database in module state, loading lazily on the first `getDb()`. That
 * lets this file write an old-schema `worksphere.json` into the isolated data
 * directory *before* the store ever looks, then assert what `getDb()` does with
 * it — something impossible from a suite that has already loaded the store.
 */

/** The on-disk data file this suite plants and then asks the store to read. */
const dataFile = path.join(testDataDir, "worksphere.json");

/**
 * A realistic schema-v2 workspace: the current seed, with the v3 collection
 * removed and the version stepped back.
 *
 * Built from the real seed rather than hand-written so the test proves
 * *existing data survives* — users, projects and their relationships — instead
 * of merely proving an empty shape loads.
 *
 * Planted **once, at module scope**: the store caches its database in module
 * state, so only the first `getDb()` ever reads the file. Planting inside a
 * test would leave later tests asserting against the cache and silently
 * passing on the wrong premise.
 */
function plantVersionTwoFile(): void {
  // The isolated directory is created lazily by the store's own first write,
  // so it does not exist yet when this test plants its file.
  fs.mkdirSync(testDataDir, { recursive: true });

  const { database } = buildSeed();
  const v2 = JSON.parse(JSON.stringify(database)) as Record<string, unknown>;

  delete v2.commonVaultItems; // Added in v3; a v2 file does not have it.
  delete v2.organizations; // Added in v4; a v2 file does not have it.
  delete v2.emailVerificationTokens; // Added in v4; a v2 file does not have it.
  v2.schemaVersion = 2;

  fs.writeFileSync(dataFile, JSON.stringify(v2, null, 2), "utf8");
}

plantVersionTwoFile();

describe("migrating an older data file", () => {
  it("brings a v2 workspace forward to the current schema", () => {
    const db = getDb();

    assert.equal(db.schemaVersion, SCHEMA_VERSION);
    // The v3 collection must exist after migration — otherwise the Common
    // Vault routes read `undefined` and every list crashes.
    assert.ok(Array.isArray(db.commonVaultItems));
    // And the v4 signup collections (v2 → v4 runs both steps in order).
    assert.ok(Array.isArray(db.organizations));
    assert.ok(Array.isArray(db.emailVerificationTokens));
  });

  it("keeps the existing workspace rather than reseeding it", () => {
    // The migration must not fall through to "file unreadable, reseed" — that
    // is how real data is lost. Comparing against the planted file proves the
    // same rows were carried forward.
    const planted = JSON.parse(fs.readFileSync(dataFile, "utf8")) as {
      users: Array<{ id: string; email: string }>;
      projects: Array<{ id: string }>;
      tasks: Array<{ id: string }>;
    };
    const db = getDb();

    assert.equal(db.users.length, planted.users.length);
    assert.equal(db.projects.length, planted.projects.length);
    assert.equal(db.tasks.length, planted.tasks.length);
    assert.deepEqual(
      db.users.map((u) => u.email).sort(),
      planted.users.map((u) => u.email).sort(),
    );
  });

  it("leaves a migrated workspace with an empty common vault, not seeded rows", () => {
    // Injecting demo credentials into a live workspace's vault would be wrong;
    // the migration only makes room for them.
    assert.deepEqual(getDb().commonVaultItems, []);
  });

  it("leaves the v4 signup collections empty, not seeded rows", () => {
    // Same rule for organizations and verification tokens: an upgraded
    // workspace has never signed anyone up, so both start empty.
    assert.deepEqual(getDb().organizations, []);
    assert.deepEqual(getDb().emailVerificationTokens, []);
  });

  it("writes the migrated file back so the upgrade happens once", () => {
    // The load above already migrated and persisted; a re-read of the file
    // must therefore report the current version, so the next boot skips the
    // migration entirely.
    const onDisk = JSON.parse(fs.readFileSync(dataFile, "utf8")) as {
      schemaVersion: number;
      commonVaultItems: unknown[];
    };
    assert.equal(onDisk.schemaVersion, SCHEMA_VERSION);
    assert.ok(Array.isArray(onDisk.commonVaultItems));

    assert.equal(getDb().schemaVersion, SCHEMA_VERSION);
  });

  it("keeps project vault secrets decryptable across the upgrade", () => {
    // The payload file is version-independent, but a migration that reshaped
    // the data could orphan the keys that reference it. This is the property
    // the corrupted datastore actually broke.
    const db = getDb();

    const first = db.vaultItems[0];
    assert.ok(first, "the seed must include a project vault item");

    const value = getVaultPayload(first.projectId, first.id);
    assert.equal(typeof value, "string");
    assert.ok((value ?? "").length > 0);
  });
});
