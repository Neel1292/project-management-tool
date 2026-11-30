import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { ALL_COLLECTION_NAMES, COLLECTIONS } from "../collections";
import { getMeta, getOrgSecuritySettings, getPermissionMatrix } from "../repositories/appConfig";
import { startServer, type TestServer } from "../../test/harness";
import { bootstrapEmptyProductionDatabase } from "./production-bootstrap";

let server: TestServer;

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.close();
});

describe("empty production database bootstrap", () => {
  it("initializes only configuration, never demo users, projects or secrets", async () => {
    const db = requireMongoDb();
    // Only this test file's isolated worksphere_test_* database is changed.
    for (const name of ALL_COLLECTION_NAMES) {
      await db.collection(name).deleteMany({});
    }
    assert.equal(await bootstrapEmptyProductionDatabase(), true);

    assert.equal((await getMeta()).schemaVersion, 4);
    assert.equal((await getOrgSecuritySettings()).ssoStatus, "available");
    assert.equal((await getOrgSecuritySettings()).ssoProvider, "");
    assert.ok(Object.keys(await getPermissionMatrix()).length > 0);

    for (const name of [
      COLLECTIONS.users,
      COLLECTIONS.organizations,
      COLLECTIONS.projects,
      COLLECTIONS.tasks,
      COLLECTIONS.authSessions,
      COLLECTIONS.vaultItems,
      COLLECTIONS.vaultPayloads,
      COLLECTIONS.commonVaultItems,
      COLLECTIONS.emailVerificationTokens,
    ]) {
      assert.equal(await db.collection(name).countDocuments(), 0, `${name} must remain empty`);
    }
    const preview = await db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.appConfig).findOne({ _id: "dailySummaryPreview" });
    assert.deepEqual(preview?.projectsWorkedOn, []);
    assert.deepEqual(preview?.items, []);

    // Reboot must not modify or duplicate configuration rows.
    assert.equal(await bootstrapEmptyProductionDatabase(), false);
    assert.equal(await db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.appConfig).countDocuments(), 5);
  });

  it("refuses to initialize a partially populated database with no schema marker", async () => {
    const db = requireMongoDb();
    await db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.appConfig).deleteOne({ _id: "meta" });
    await assert.rejects(() => bootstrapEmptyProductionDatabase(), /contains records without a schema marker/);
    assert.equal(await db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.appConfig).countDocuments(), 4);
  });
});
