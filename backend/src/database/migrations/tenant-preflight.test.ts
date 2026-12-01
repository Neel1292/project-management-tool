import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { startServer, type TestServer } from "../../test/harness";
import { ALL_COLLECTION_NAMES, COLLECTIONS } from "../collections";
import { assertInventoryComplete, OWNERSHIP_INVENTORY } from "./tenant-ownership-inventory";
import { auditTenantOwnership } from "./tenant-preflight";
import { migrationPreflightSummary } from "./tenant-preflight-types";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

describe("read-only tenant migration preflight", () => {
  it("reports legacy unowned records without changing or assigning ownership", async () => {
    const db = requireMongoDb();
    const projects = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.projects);
    const before = await projects.findOne({ _id: "proj-1" });
    assert.ok(before);
    assert.equal(before.organizationId, undefined);

    const report = await auditTenantOwnership();
    const projectCounts = report.collections.find((entry) => entry.collection === COLLECTIONS.projects);
    assert.ok(projectCounts);
    assert.ok(projectCounts.missingOwner > 0);
    assert.equal(report.mode, "read-only");
    assert.equal(report.safeToMigrateAutomatically, false);
    assert.deepEqual(await projects.findOne({ _id: "proj-1" }), before);
  });

  it("counts unknown organizations, orphan memberships and inconsistent project references", async () => {
    const db = requireMongoDb();
    const orgs = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.organizations);
    const projects = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.projects);
    const tasks = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.tasks);
    const memberships = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.organizationMemberships);

    await orgs.insertOne({ _id: "t2-a", id: "t2-a" });
    await projects.insertOne({
      _id: "preflight-project", id: "preflight-project",
      key: "PREAUDIT", organizationId: "t2-a",
    });
    await tasks.insertOne({
      _id: "preflight-task", id: "preflight-task",
      projectId: "preflight-project", organizationId: "t2-b",
    });
    await memberships.insertOne({
      _id: "t2-a:missing-user", organizationId: "t2-a",
      userId: "missing-user", status: "active",
    });

    const report = await auditTenantOwnership();
    const taskCounts = report.collections.find((entry) => entry.collection === COLLECTIONS.tasks);
    assert.ok(taskCounts);
    assert.ok(taskCounts.unknownOrganization >= 1);
    assert.ok(report.orphanMemberships >= 1);
    assert.ok(report.crossTenantProjectReferences.tasks >= 1);

    // The preflight must never rewrite or remove the suspicious records.
    assert.equal((await tasks.findOne({ _id: "preflight-task" }))?.organizationId, "t2-b");
    assert.ok(await memberships.findOne({ _id: "t2-a:missing-user" }));
  });

  it("returns only aggregate counts and no customer identifiers or secret data", async () => {
    const json = migrationPreflightSummary(await auditTenantOwnership());
    assert.ok(json.includes('"safeToMigrateAutomatically": false'));
    assert.ok(json.includes('"missingOwner"'));
    assert.ok(!json.includes("riley.chen@worksphere.io"));
    assert.ok(!json.includes("user-5"));
    assert.ok(!json.includes("proj-1"));
    assert.ok(!json.includes("passwordHash"));
  });
  it("classifies every collection exactly once and fails on unreviewed additions", () => {
    assert.doesNotThrow(() => assertInventoryComplete());
    assert.equal(OWNERSHIP_INVENTORY.length, ALL_COLLECTION_NAMES.length);
    assert.throws(
      () => assertInventoryComplete([...ALL_COLLECTION_NAMES, "new_customer_collection"]),
      /does not cover all collections/,
    );
    assert.throws(
      () => assertInventoryComplete(ALL_COLLECTION_NAMES,
        [...OWNERSHIP_INVENTORY, OWNERSHIP_INVENTORY[0]]),
      /Duplicate or unrecognized/,
    );
  });

  it("reports counts for ALL collections without reading or modifying sensitive records", async () => {
    const db = requireMongoDb();
    const vaultBefore = await db.collection(COLLECTIONS.vaultPayloads).countDocuments();
    const membershipBefore = await db.collection(COLLECTIONS.organizationMemberships).countDocuments();
    const report = await auditTenantOwnership();
    assert.equal(report.extendedCollections.length, ALL_COLLECTION_NAMES.length);

    const byName = new Map(report.extendedCollections.map((entry) => [entry.collection, entry]));
    assert.equal(byName.size, ALL_COLLECTION_NAMES.length);
    assert.equal(byName.get(COLLECTIONS.vaultPayloads)?.ownership, "manual");
    assert.equal(byName.get(COLLECTIONS.vaultPayloads)?.total, vaultBefore);
    assert.equal(byName.get(COLLECTIONS.integrationCatalog)?.ownership, "system");
    assert.equal(byName.get(COLLECTIONS.organizationMemberships)?.ownership, "manual");
    assert.ok((byName.get(COLLECTIONS.projects)?.missingOrInvalidTenantKey ?? 0) > 0);
    assert.equal(await db.collection(COLLECTIONS.vaultPayloads).countDocuments(), vaultBefore);
    assert.equal(await db.collection(COLLECTIONS.organizationMemberships).countDocuments(), membershipBefore);
    const output = migrationPreflightSummary(report);
    assert.ok(!output.includes("\\\"payload\\\":"));
    assert.ok(!output.includes("riley.chen@worksphere.io"));
  });

  it("counts missing user/project references without exposing their values", async () => {
    const db = requireMongoDb();
    const notifications = db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.notifications);
    const vault = db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.vaultItems);

    await notifications.insertOne({ _id: "t2-notification-orphan", userId: "nonexistent-user" });
    await vault.insertOne({ _id: "t2-vault-orphan", projectId: "nonexistent-project" });
    const report = await auditTenantOwnership();
    const notificationsCount = report.extendedCollections.find((x) => x.collection === COLLECTIONS.notifications);
    const vaultCount = report.extendedCollections.find((x) => x.collection === COLLECTIONS.vaultItems);
    assert.ok((notificationsCount?.danglingReference ?? 0) >= 1);
    assert.ok((vaultCount?.danglingReference ?? 0) >= 1);
    assert.ok((vaultCount?.missingOrInvalidTenantKey ?? 0) >= 1);
    const summary = migrationPreflightSummary(report);
    assert.ok(!summary.includes("t2-notification-orphan"));
    assert.ok(!summary.includes("nonexistent-project"));
  });

});
